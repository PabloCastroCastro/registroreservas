import express from 'express';
import fs from 'fs';
import { authGuard, adminGuard } from '../middleware/auth.js';
import { emitirFactura, vistaPrevia, facturaDeReserva, FacturaExistenteError, DatosFacturaError } from '../invoices/invoices.js';
import sendMail from '../mail/sendMail.js';
import listInvoices from '../invoices/listInvoices.js';
import { getInformeResumen } from '../invoices/informeGestoria.js';
import { generateInformeExcel } from '../excel/generateInformeGestoria.js';
import executeQuery from '../sql/sqlUtils.js';
import { isValidEmailFormat } from '../validation/email.js';

const router = express.Router();

const CONFIRMATION_NUMBER_RE = /^\d{11}$/;

// La reserva de la factura: bookingId en el cuerpo
function reservaDelCuerpo(body) {
    const bookingId = Number(body?.bookingId);
    return Number.isInteger(bookingId) && bookingId > 0 ? bookingId : null;
}

function responderError(res, err, contexto) {
    if (err instanceof FacturaExistenteError) {
        return res.status(409).json({ message: err.message, invoice: err.factura });
    }
    if (err instanceof DatosFacturaError) {
        return res.status(400).json({ message: err.message });
    }
    if (err?.code === 'EEXIST') {
        // Hay un PDF con ese número sin registro en la base de datos (p. ej. sin migrar)
        return res.status(409).json({ message: 'Ya existe un PDF con ese número de factura sin registro en la base de datos' });
    }
    console.error(contexto, err);
    return res.sendStatus(500);
}

router.post('/factura/preview', async function (req, res) {
    if (!authGuard(req, res)) return;

    const bookingId = reservaDelCuerpo(req.body);
    if (!bookingId) return res.status(400).json({ message: 'Falta la reserva (bookingId)' });
    try {
        const buffer = await vistaPrevia(bookingId, req.body);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline; filename="preview.pdf"');
        res.send(buffer);
    } catch (err) {
        responderError(res, err, 'Error generando preview factura:');
    }
});

// Emite la factura de una reserva. Si ya tiene una, no se vuelve a emitir: 409 con la existente.
router.post('/factura', async function (req, res) {
    if (!authGuard(req, res)) return;

    if (req.body.email && !isValidEmailFormat(req.body.email)) {
        return res.status(400).json({ message: 'El email no tiene un formato válido' });
    }
    const bookingId = reservaDelCuerpo(req.body);
    if (!bookingId) return res.status(400).json({ message: 'Falta la reserva (bookingId)' });

    try {
        const factura = await emitirFactura(bookingId, req.body);
        const d = factura.destinatario;
        sendMail(factura.numero, d.nombre, d.apellidos ?? '', d.email, req.body.enviarACliente === true);
        res.status(201).json({ message: 'Factura emitida', invoice: await facturaDeReserva(bookingId) });
    } catch (err) {
        responderError(res, err, 'Error emitiendo factura:');
    }
});

// La factura emitida de una reserva, o 404 si no tiene
router.get('/factura/reserva/:bookingId', async function (req, res) {
    if (!authGuard(req, res)) return;

    const bookingId = Number(req.params.bookingId);
    if (!Number.isInteger(bookingId) || bookingId <= 0) return res.sendStatus(400);
    try {
        const factura = await facturaDeReserva(bookingId);
        if (!factura) return res.sendStatus(404);
        res.json(factura);
    } catch (err) {
        responderError(res, err, 'Error buscando la factura de la reserva:');
    }
});

router.get('/factura/list', async function (req, res) {
    if (!adminGuard(req, res)) return;

    try {
        const { year, quarter } = req.query;
        const invoices = await listInvoices(year, quarter);
        res.json(invoices);
    } catch (err) {
        console.error('Error listando facturas:', err);
        res.sendStatus(500);
    }
});

router.get('/factura/informe', async function (req, res) {
    if (!adminGuard(req, res)) return;

    try {
        const { year, quarter } = req.query;
        const informe = await getInformeResumen(year, quarter);
        res.json(informe);
    } catch (err) {
        console.error('Error generando informe de gestoría:', err);
        res.sendStatus(500);
    }
});

router.get('/factura/informe/excel', async function (req, res) {
    if (!adminGuard(req, res)) return;

    try {
        const { year, quarter } = req.query;
        const buffer = await generateInformeExcel(year, quarter);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="InformeGestoria_${year}T${quarter}.xlsx"`);
        res.send(buffer);
    } catch (err) {
        console.error('Error generando Excel de informe de gestoría:', err);
        res.sendStatus(500);
    }
});

router.get('/factura/:confirmationNumber/pdf', function (req, res) {
    if (!adminGuard(req, res)) return;

    const { confirmationNumber } = req.params;
    if (!CONFIRMATION_NUMBER_RE.test(confirmationNumber)) return res.sendStatus(400);

    try {
        const buffer = fs.readFileSync('./facturas-cliente/' + confirmationNumber + '.pdf');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${confirmationNumber}.pdf"`);
        res.send(buffer);
    } catch (err) {
        res.sendStatus(404);
    }
});

router.post('/factura/:confirmationNumber/resend', async function (req, res) {
    if (!adminGuard(req, res)) return;

    const { confirmationNumber } = req.params;
    if (!CONFIRMATION_NUMBER_RE.test(confirmationNumber)) return res.sendStatus(400);

    try {
        const rows = await executeQuery(
            `SELECT c.name, c.surname, c.email FROM casademiranda.bookings b
             INNER JOIN casademiranda.booking_customer bc ON b.booking_id = bc.booking_id
             INNER JOIN casademiranda.customers c ON bc.customer_id = c.customer_id AND c.made_booking = 1
             WHERE b.confirmation_number = ?`,
            [confirmationNumber]
        );
        if (!rows || rows.length === 0) return res.sendStatus(404);

        const { name, surname, email } = rows[0];
        sendMail(confirmationNumber, name, surname, email);
        res.sendStatus(200);
    } catch (err) {
        console.error('Error reenviando factura:', err);
        res.sendStatus(500);
    }
});

export default router;
