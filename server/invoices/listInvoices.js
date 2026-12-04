import executeQuery from '../sql/sqlUtils.js';

// Condición y parámetros para filtrar facturas por año y trimestre de la fecha de la factura
export function filtroPeriodo(year, quarter, alias = 'i') {
    const condiciones = [];
    const parametros = [];
    if (year) {
        condiciones.push(`YEAR(${alias}.issue_date) = ?`);
        parametros.push(Number(year));
    }
    if (quarter) {
        condiciones.push(`QUARTER(${alias}.issue_date) = ?`);
        parametros.push(Number(quarter));
    }
    return { where: condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '', parametros };
}

// Facturas emitidas del periodo, leídas de la tabla invoices (GH-197): el importe es el de la
// factura, no se recalcula desde la reserva.
const listInvoices = async (year, quarter) => {
    const { where, parametros } = filtroPeriodo(year, quarter);
    const filas = await executeQuery(
        `SELECT i.invoice_number, i.recipient_name, i.recipient_surnames, i.recipient_company,
                DATE_FORMAT(i.check_out, '%Y-%m-%d') AS check_out, i.total_amount
         FROM casademiranda.invoices i
         ${where}
         ORDER BY i.invoice_number`,
        parametros
    );
    return (filas ?? []).map(f => ({
        confirmationNumber: f.invoice_number,
        guest: f.recipient_company ?? [f.recipient_name, f.recipient_surnames].filter(Boolean).join(' '),
        checkOut: f.check_out,
        total: Number(f.total_amount),
    }));
};

export default listInvoices;
