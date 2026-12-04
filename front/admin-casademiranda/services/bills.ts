import type { Bill, CreateBillResult, InvoiceSummary } from '../interfaces/bill'
import { getToken } from '../auth/auth';
import { API_HOST } from './config';

const API_URL = `${API_HOST}/factura`;

async function mensajeDeError(response: Response): Promise<string> {
    try {
        const data = await response.json();
        if (data?.message) return data.message;
    } catch { /* sin cuerpo JSON */ }
    return `Error HTTP ${response.status}`;
}

export async function previewBill(bill: Bill): Promise<Blob> {
    const token = getToken();
    const response = await fetch(`${API_URL}/preview`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(bill)
    });
    if (!response.ok) throw new Error(await mensajeDeError(response));
    return response.blob();
}

// Emite la factura. Si la reserva ya tenía una, devuelve ok: false, status 409 y la existente.
export async function createBill(bill: Bill): Promise<CreateBillResult> {
    const token = getToken();
    const response = await fetch(`${API_URL}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(bill)
    });
    let data: any = null;
    try { data = await response.json(); } catch { /* sin cuerpo JSON */ }
    if (response.ok) return { ok: true, invoice: data.invoice };
    return { ok: false, status: response.status, message: data?.message ?? `Error HTTP ${response.status}`, invoice: data?.invoice };
}

// La factura emitida de una reserva, o null si no tiene
export async function getInvoiceForBooking(bookingId: number | string): Promise<InvoiceSummary | null> {
    const token = getToken();
    const response = await fetch(`${API_URL}/reserva/${bookingId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(await mensajeDeError(response));
    return response.json();
}
