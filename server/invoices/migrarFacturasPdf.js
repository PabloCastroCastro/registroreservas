// Carga en la tabla invoices las facturas emitidas antes de GH-197, a partir de sus PDF.
//
//   docker compose exec backend node invoices/migrarFacturasPdf.js            simula y muestra el resumen
//   docker compose exec backend node invoices/migrarFacturasPdf.js --aplicar  las guarda
//
// El PDF es lo que se entregó al cliente, así que es la fuente: número, fecha, fechas de estancia,
// destinatario, concepto, líneas y total salen de él (pdftotext). La reserva se busca por el número.
// Se comprueba que las líneas suman el total. Las ya cargadas se saltan, así que se puede repetir.
// Los PDF no se tocan. El resumen no muestra datos personales.
import fs from 'fs';
import { execFileSync } from 'child_process';
import executeQuery, { withTransaction } from '../sql/sqlUtils.js';
import { FACTURAS_DIR, IVA_POR_DEFECTO, aCentimos, calcularIva, insertarFactura } from './invoices.js';

const APLICAR = process.argv.includes('--aplicar');
const FECHA = /(\d{1,2})\/(\d{1,2})\/(\d{4})/;
const DOS_FECHAS = /\s*(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*$/;
const LINEA = /^\s*(.+?)\s{2,}(\d+)\s{2,}(-?[\d.]+) €\s{2,}(-?[\d.]+) €\s*$/;

const iso = (dmy) => {
    const [, d, m, y] = dmy.match(FECHA);
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
};
const vacioANull = (v) => (v == null || v.trim() === '' || v.trim() === '—' ? null : v.trim());

function tipoLinea(descripcion) {
    if (/^Habitación/.test(descripcion)) return 'habitacion';
    if (/^Supletoria/.test(descripcion)) return 'supletoria';
    if (/^Desayuno/.test(descripcion)) return 'desayuno';
    return 'extra';
}

export function leerPdf(texto) {
    const lineasTexto = texto.split('\n');
    const numero = (texto.match(/Número Factura:\s*(\d+)/) ?? [])[1];
    const fecha = (texto.match(/Fecha:\s*(\d{1,2}\/\d{1,2}\/\d{4})/) ?? [])[1];
    if (!numero || !fecha) throw new Error('no se encuentran el número o la fecha');

    const iDatos = lineasTexto.findIndex(l => DOS_FECHAS.test(l));
    if (iDatos < 0) throw new Error('no se encuentran las fechas de entrada y salida');
    const [, entrada, salida] = lineasTexto[iDatos].match(DOS_FECHAS);
    const iTabla = lineasTexto.findIndex(l => /^\s*Descripción\s/.test(l));

    const empresa = /^\s*Cliente:/m.test(texto);
    const destinatario = { tipo: empresa ? 'empresa' : 'personal', nombre: null, apellidos: null, empresa: null,
        nif: null, direccion: null, codigoPostalCiudad: null, pais: null, email: null };
    if (empresa) {
        const iCliente = lineasTexto.findIndex(l => /^\s*Cliente:/.test(l));
        const fin = lineasTexto.findIndex((l, i) => i > iCliente && /^\s*(Concepto:|Descripción\s)/.test(l));
        const valores = lineasTexto.slice(iCliente + 1, fin)
            .map(l => l.replace(DOS_FECHAS, '').trim())
            .filter(Boolean);
        const k = valores.findIndex(v => v.startsWith('NIF:'));
        if (k < 1) throw new Error('no se encuentra el NIF del cliente');
        destinatario.nif = vacioANull(valores[k].slice(4));
        destinatario.nombre = valores[k - 1];
        destinatario.empresa = k >= 2 ? valores[k - 2] : null;
        [destinatario.direccion, destinatario.codigoPostalCiudad, destinatario.pais] = valores.slice(k + 1).map(vacioANull);
    } else {
        const [nombre, dni] = lineasTexto[iDatos].replace(DOS_FECHAS, '').trim().split(/\s{2,}/);
        destinatario.nombre = vacioANull(nombre);
        destinatario.nif = vacioANull(dni);
        const iDireccion = lineasTexto.findIndex(l => /^\s*Dirección:/.test(l));
        if (iDireccion >= 0) destinatario.direccion = vacioANull(lineasTexto[iDireccion + 1]);
    }
    if (!destinatario.nombre) throw new Error('no se encuentra el nombre del cliente');

    const iConcepto = lineasTexto.findIndex(l => /^\s*Concepto:/.test(l));
    const concepto = iConcepto >= 0 ? vacioANull(lineasTexto[iConcepto + 1]) : null;

    const lineas = lineasTexto.slice(iTabla + 1)
        .map(l => l.match(LINEA))
        .filter(Boolean)
        .map(([, descripcion, cantidad, precio, total]) => ({
            tipo: tipoLinea(descripcion.trim()), descripcion: descripcion.trim(), cantidad: Number(cantidad),
            precio: Number(precio), total: Number(total), iva: IVA_POR_DEFECTO,
        }));
    if (lineas.length === 0) throw new Error('no se encuentran líneas');

    const subtotal = (texto.match(/Subtotal\s+(-?[\d.]+) €/) ?? [])[1];
    if (subtotal == null) throw new Error('no se encuentra el total');
    const importes = calcularIva(lineas);
    if (Math.abs(importes.total - Number(subtotal)) >= 0.005) {
        throw new Error(`las líneas suman ${importes.total.toFixed(2)} y el total es ${subtotal}`);
    }

    return { numero, fechaEmision: iso(fecha), checkIn: iso(entrada), checkOut: iso(salida), destinatario, concepto, lineas, importes };
}

async function main() {
    const ficheros = fs.readdirSync(FACTURAS_DIR).filter(f => /^\d{11}\.pdf$/.test(f)).sort();
    const yaCargadas = new Set((await executeQuery('SELECT invoice_number FROM casademiranda.invoices') ?? []).map(f => f.invoice_number));
    const errores = [];
    let cargadas = 0, saltadas = 0, totalCargado = 0, empresas = 0;

    for (const fichero of ficheros) {
        const numero = fichero.slice(0, 11);
        if (yaCargadas.has(numero)) { saltadas++; continue; }
        try {
            const ruta = `${FACTURAS_DIR}/${fichero}`;
            const factura = leerPdf(execFileSync('pdftotext', ['-layout', ruta, '-']).toString());
            if (factura.numero !== numero) throw new Error(`el PDF dice ser la factura ${factura.numero}`);
            const [reserva] = await executeQuery('SELECT booking_id FROM casademiranda.bookings WHERE confirmation_number = ?', [numero]) ?? [];
            if (!reserva) throw new Error('no hay ninguna reserva con ese número');
            factura.bookingId = reserva.booking_id;

            if (APLICAR) {
                const creada = fs.statSync(ruta).mtime;
                await withTransaction(async (query) => {
                    const id = await insertarFactura(query, factura, { pdfFile: fichero, source: 'migrada_pdf' });
                    // Fecha de creación: la del PDF, para conservar cuándo se emitió de verdad
                    await query('UPDATE casademiranda.invoices SET created_at = ? WHERE invoice_id = ?', [creada, id]);
                });
            }
            cargadas++;
            totalCargado = aCentimos(totalCargado + factura.importes.total);
            if (factura.destinatario.tipo === 'empresa') empresas++;
        } catch (err) {
            errores.push(`${numero}: ${err.message}`);
        }
    }

    console.log(`${APLICAR ? 'APLICADO' : 'SIMULACIÓN (añade --aplicar para guardar)'}`);
    console.log(`PDF: ${ficheros.length}  ya cargadas: ${saltadas}  ${APLICAR ? 'cargadas' : 'se cargarían'}: ${cargadas} (${empresas} a empresa, ${totalCargado.toFixed(2)} €)  errores: ${errores.length}`);
    errores.forEach(e => console.log(`  ERROR ${e}`));
    process.exit(errores.length ? 1 : 0);
}

if (process.argv[1]?.endsWith('migrarFacturasPdf.js')) main();
