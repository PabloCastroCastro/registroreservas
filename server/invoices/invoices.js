// Facturas emitidas como registro en base de datos (GH-197).
//
// Una factura se construye a partir de la reserva (habitaciones, supletorias, noches) más lo que se
// rellena en el formulario (destinatario, concepto y extras). Se guarda con sus líneas y su IVA, y el
// PDF se genera a partir de ese registro. Una factura emitida no se modifica ni se vuelve a emitir:
// se corrige con una rectificativa (segunda fase de GH-197).
import fs from 'fs';
import executeQuery, { withTransaction } from '../sql/sqlUtils.js';
import { buildPDF } from '../pdf/createPDF.js';

export const FACTURAS_DIR = './facturas-cliente';
export const IVA_POR_DEFECTO = 10;
export const TIPOS_IVA = [10, 21];

export class FacturaExistenteError extends Error {
    constructor(factura) {
        super(`La reserva ya tiene la factura ${factura.invoiceNumber}`);
        this.factura = factura;
    }
}

export class DatosFacturaError extends Error {}

// Redondeo a céntimos. El épsilon evita que 1,005 se quede en 1,00 por la representación binaria.
export const aCentimos = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// "2026-09-28" -> "28/9/2026", el formato que ya llevaban los PDF
export const fechaPdf = (iso) => {
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    return `${d}/${m}/${y}`;
};

// Precios con IVA incluido: por cada tipo, base = total / (1 + tipo) redondeada a céntimos y
// cuota = total - base, de modo que base + cuota da siempre el total.
export function calcularIva(lineas) {
    const porTipo = new Map();
    for (const linea of lineas) {
        const tipo = Number(linea.iva);
        porTipo.set(tipo, aCentimos((porTipo.get(tipo) ?? 0) + linea.total));
    }
    const desglose = [...porTipo.entries()]
        .sort(([a], [b]) => a - b)
        .map(([tipo, total]) => {
            const base = aCentimos(total / (1 + tipo / 100));
            return { tipo, base, cuota: aCentimos(total - base), total };
        });
    return {
        desglose,
        base: aCentimos(desglose.reduce((s, d) => s + d.base, 0)),
        cuota: aCentimos(desglose.reduce((s, d) => s + d.cuota, 0)),
        total: aCentimos(lineas.reduce((s, l) => s + l.total, 0)),
    };
}

async function leerReserva(bookingId, query = executeQuery) {
    const [reserva] = await query(
        `SELECT booking_id, confirmation_number,
                DATE_FORMAT(check_in, '%Y-%m-%d') AS check_in, DATE_FORMAT(check_out, '%Y-%m-%d') AS check_out,
                DATEDIFF(check_out, check_in) AS noches
         FROM casademiranda.bookings WHERE booking_id = ?`,
        [bookingId]
    ) ?? [];
    if (!reserva) throw new DatosFacturaError('La reserva no existe');
    const habitaciones = await query(
        `SELECT r.name, br.price, brex.number_bed, brex.price_bed
         FROM casademiranda.booking_room br
         INNER JOIN casademiranda.rooms r ON r.room_id = br.room_id
         LEFT JOIN casademiranda.booking_room_extra_bed brex ON brex.booking_room_id = br.booking_room_id
         WHERE br.booking_id = ?
         ORDER BY br.booking_room_id`,
        [bookingId]
    );
    return { reserva, habitaciones: habitaciones ?? [] };
}

function lineasDeReserva(noches, habitaciones) {
    const lineas = [];
    for (const h of habitaciones) {
        const precio = Number(h.price);
        lineas.push({ tipo: 'habitacion', descripcion: `Habitación Doble (${h.name})`, cantidad: noches,
            precio, total: aCentimos(noches * precio), iva: IVA_POR_DEFECTO });
        const camas = Number(h.number_bed ?? 0);
        if (camas > 0) {
            const precioCama = Number(h.price_bed ?? 0);
            lineas.push({ tipo: 'supletoria', descripcion: camas > 1 ? `Supletoria (${camas})` : 'Supletoria',
                cantidad: noches * camas, precio: precioCama, total: aCentimos(noches * camas * precioCama), iva: IVA_POR_DEFECTO });
        }
        lineas.push({ tipo: 'desayuno', descripcion: 'Desayuno incluido', cantidad: noches, precio: 0, total: 0, iva: IVA_POR_DEFECTO });
    }
    return lineas;
}

function lineasDeExtras(extras) {
    let lista = extras ?? [];
    if (typeof lista === 'string') {
        try { lista = JSON.parse(lista); } catch { throw new DatosFacturaError('Los extras no son válidos'); }
    }
    if (!Array.isArray(lista)) throw new DatosFacturaError('Los extras no son válidos');
    return lista
        .filter(e => String(e?.descripcion ?? '').trim() !== '')
        .map(e => {
            const precio = Number(e.precio);
            const iva = e.iva == null || e.iva === '' ? IVA_POR_DEFECTO : Number(e.iva);
            if (!Number.isFinite(precio)) throw new DatosFacturaError(`El precio del extra «${e.descripcion}» no es válido`);
            if (!TIPOS_IVA.includes(iva)) throw new DatosFacturaError(`El IVA del extra «${e.descripcion}» debe ser ${TIPOS_IVA.join(' o ')} %`);
            return { tipo: 'extra', descripcion: String(e.descripcion).trim().slice(0, 200), cantidad: 1,
                precio, total: aCentimos(precio), iva };
        });
}

const texto = (v, max) => {
    const t = String(v ?? '').trim();
    return t === '' ? null : t.slice(0, max);
};

// La factura que se emitiría para la reserva con los datos del formulario, sin guardarla.
export async function construirBorrador(bookingId, body, query = executeQuery) {
    const { reserva, habitaciones } = await leerReserva(bookingId, query);
    if (habitaciones.length === 0) throw new DatosFacturaError('La reserva no tiene habitaciones');
    const lineas = [...lineasDeReserva(Number(reserva.noches), habitaciones), ...lineasDeExtras(body.extras)];
    const tipo = body.tipo === 'empresa' ? 'empresa' : 'personal';
    const nombre = texto(body.nombre, 200);
    if (!nombre) throw new DatosFacturaError('Falta el nombre del destinatario');
    return {
        numero: reserva.confirmation_number,
        fechaEmision: reserva.check_out,
        bookingId: reserva.booking_id,
        checkIn: reserva.check_in,
        checkOut: reserva.check_out,
        destinatario: {
            tipo,
            nombre,
            apellidos: texto(body.apellidos, 200),
            empresa: tipo === 'empresa' ? texto(body.nombreEmpresa, 200) : null,
            nif: texto(body.dni, 30),
            direccion: texto(body.direccion, 300),
            codigoPostalCiudad: tipo === 'empresa' ? texto(body.codigoPostalCiudad, 200) : null,
            pais: tipo === 'empresa' ? texto(body.pais, 100) : null,
            email: texto(body.email, 200),
        },
        concepto: texto(body.concepto, 300),
        lineas,
        importes: calcularIva(lineas),
    };
}

// Lo que necesita el PDF, venga de un borrador o de una factura guardada
export function documentoPdf(f) {
    return {
        numero: f.numero,
        fecha: fechaPdf(f.fechaEmision),
        fechaCheckIn: fechaPdf(f.checkIn),
        fechaCheckOut: fechaPdf(f.checkOut),
        tipo: f.destinatario.tipo,
        concepto: f.concepto,
        cliente: {
            nombre: f.destinatario.nombre,
            apellidos: f.destinatario.apellidos,
            dni: f.destinatario.nif,
            direccion: f.destinatario.direccion,
            nombreEmpresa: f.destinatario.empresa,
            codigoPostalCiudad: f.destinatario.codigoPostalCiudad,
            pais: f.destinatario.pais,
        },
        lineas: f.lineas.map(l => ({ descripcion: l.descripcion, cantidad: l.cantidad, precio: l.precio, total: l.total })),
        total: f.importes.total,
        tiposIva: f.importes.desglose.map(d => d.tipo),
    };
}

export const vistaPrevia = async (bookingId, body) => buildPDF(documentoPdf(await construirBorrador(bookingId, body)));

const resumen = (fila) => fila && ({
    invoiceId: fila.invoice_id,
    invoiceNumber: fila.invoice_number,
    issueDate: fila.issue_date,
    total: Number(fila.total_amount),
    recipient: [fila.recipient_name, fila.recipient_surnames].filter(Boolean).join(' '),
    source: fila.source,
    createdAt: fila.created_at,
});

const SELECT_RESUMEN = `SELECT invoice_id, invoice_number, DATE_FORMAT(issue_date, '%Y-%m-%d') AS issue_date,
    total_amount, recipient_name, recipient_surnames, source, created_at FROM casademiranda.invoices`;

export async function facturaDeReserva(bookingId, query = executeQuery) {
    const filas = await query(`${SELECT_RESUMEN} WHERE booking_id = ? AND invoice_kind = 'ordinaria'`, [bookingId]);
    // executeQuery devuelve undefined si la consulta falla: no se puede dar por «sin factura»
    if (!Array.isArray(filas)) throw new Error('No se ha podido consultar la factura de la reserva');
    return resumen(filas[0]) ?? null;
}

export async function insertarFactura(query, f, { pdfFile, source }) {
    const d = f.destinatario;
    const resultado = await query(
        `INSERT INTO casademiranda.invoices
            (invoice_number, issue_date, booking_id, recipient_type, recipient_name, recipient_surnames,
             recipient_company, recipient_nif, recipient_address, recipient_postal_city, recipient_country,
             recipient_email, concept, check_in, check_out, base_amount, vat_amount, total_amount, pdf_file, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [f.numero, f.fechaEmision, f.bookingId, d.tipo, d.nombre, d.apellidos, d.empresa, d.nif, d.direccion,
         d.codigoPostalCiudad, d.pais, d.email, f.concepto, f.checkIn, f.checkOut,
         f.importes.base, f.importes.cuota, f.importes.total, pdfFile, source]
    );
    const invoiceId = resultado.insertId;
    for (const [i, l] of f.lineas.entries()) {
        await query(
            `INSERT INTO casademiranda.invoice_lines
                (invoice_id, line_order, line_type, description, quantity, unit_price, line_total, vat_rate)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [invoiceId, i + 1, l.tipo, l.descripcion, l.cantidad, l.precio, l.total, l.iva]
        );
    }
    for (const v of f.importes.desglose) {
        await query(
            'INSERT INTO casademiranda.invoice_vat_lines (invoice_id, vat_rate, base_amount, vat_amount) VALUES (?, ?, ?, ?)',
            [invoiceId, v.tipo, v.base, v.cuota]
        );
    }
    return invoiceId;
}

// Emite la factura de la reserva: la guarda y escribe su PDF, todo o nada. Si la reserva ya tiene
// factura, no se vuelve a emitir (FacturaExistenteError).
export async function emitirFactura(bookingId, body) {
    let pdfEscrito = null;
    try {
        return await withTransaction(async (query) => {
            // Bloquea la reserva: dos peticiones a la vez no pueden emitir dos facturas
            await query('SELECT booking_id FROM casademiranda.bookings WHERE booking_id = ? FOR UPDATE', [bookingId]);
            const existente = await facturaDeReserva(bookingId, query);
            if (existente) throw new FacturaExistenteError(existente);

            const borrador = await construirBorrador(bookingId, body, query);
            const pdfFile = `${borrador.numero}.pdf`;
            await insertarFactura(query, borrador, { pdfFile, source: 'app' });

            const buffer = await buildPDF(documentoPdf(borrador));
            fs.mkdirSync(FACTURAS_DIR, { recursive: true });
            const ruta = `${FACTURAS_DIR}/${pdfFile}`;
            // 'wx': nunca sobrescribe un PDF existente
            fs.writeFileSync(ruta, buffer, { flag: 'wx' });
            pdfEscrito = ruta;
            return { ...borrador, pdfFile };
        });
    } catch (err) {
        // Si el PDF se escribió pero la transacción no se confirmó, se borra para no dejar huérfanos
        if (pdfEscrito && !(err instanceof FacturaExistenteError)) fs.rmSync(pdfEscrito, { force: true });
        throw err;
    }
}
