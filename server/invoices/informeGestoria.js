import executeQuery from '../sql/sqlUtils.js';
import { filtroPeriodo } from './listInvoices.js';
import { aCentimos } from './invoices.js';
import { listSupplierInvoices } from './supplierInvoices.js';

// Detalle de las facturas emitidas del periodo para la gestoría, desde las líneas de cada factura
// (GH-197): una fila por habitación, con su supletoria si la tiene, y una fila por extra. La suma
// de las filas de una factura es su total.
export async function getClienteDetalle(year, quarter) {
    const { where, parametros } = filtroPeriodo(year, quarter);
    const lineas = await executeQuery(
        `SELECT i.invoice_number, DATE_FORMAT(i.check_out, '%Y-%m-%d') AS check_out,
                l.line_type, l.description, l.quantity, l.unit_price, l.line_total
         FROM casademiranda.invoices i
         INNER JOIN casademiranda.invoice_lines l ON l.invoice_id = i.invoice_id
         ${where}
         ORDER BY i.invoice_number, l.line_order`,
        parametros
    );

    const filas = [];
    let habitacion = null;
    for (const l of lineas ?? []) {
        const cantidad = Number(l.quantity);
        const precio = Number(l.unit_price);
        const total = Number(l.line_total);
        if (habitacion && habitacion.confirmationNumber !== l.invoice_number) habitacion = null;

        if (l.line_type === 'habitacion') {
            habitacion = {
                confirmationNumber: l.invoice_number,
                checkOut: l.check_out,
                nights: cantidad,
                roomName: (l.description.match(/((.+))$/) ?? [])[1] ?? l.description,
                roomPrice: precio,
                extraBedCount: null,
                extraBedPrice: null,
                total,
                notes: '',
            };
            filas.push(habitacion);
        } else if (l.line_type === 'supletoria' && habitacion) {
            // Número de camas: total / (noches x precio). Sirve también para las facturas antiguas,
            // cuyo PDF ponía como cantidad las noches aunque hubiera más de una cama.
            habitacion.extraBedPrice = precio;
            habitacion.extraBedCount = precio > 0 && habitacion.nights > 0 ? Math.round(total / (habitacion.nights * precio)) : null;
            habitacion.total = aCentimos(habitacion.total + total);
        } else if (l.line_type !== 'desayuno') {
            filas.push({
                confirmationNumber: l.invoice_number,
                checkOut: l.check_out,
                nights: null,
                roomName: null,
                roomPrice: precio,
                extraBedCount: null,
                extraBedPrice: null,
                total,
                notes: l.description,
            });
        }
    }
    return filas;
}

export async function getProveedorDetalle(year, quarter) {
    const invoices = await listSupplierInvoices(year, quarter);
    return invoices.map(inv => ({
        invoiceNumber: inv.invoiceNumber,
        date: inv.date,
        totalAmount: inv.totalAmount,
        supplierName: inv.supplierName,
        notes: inv.notes,
    }));
}

export async function getInformeResumen(year, quarter) {
    const [clientes, proveedores] = await Promise.all([
        getClienteDetalle(year, quarter),
        getProveedorDetalle(year, quarter),
    ]);
    const ingresosFacturas = clientes.reduce((sum, c) => sum + c.total, 0);
    const gastosFacturas = proveedores.reduce((sum, p) => sum + p.totalAmount, 0);
    return {
        ingresosFacturas,
        gastosFacturas,
        resultado: ingresosFacturas - gastosFacturas,
        clientes,
        proveedores,
    };
}
