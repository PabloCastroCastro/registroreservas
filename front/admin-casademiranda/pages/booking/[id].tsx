import "@/app/globals.css";
import Navbar from '../../components/navbar/navbar'
import RoomComponent from '@/components/rooms/roomComponent';
import { useRouter } from 'next/router'
import type { Booking, ResponseError, RequestUpdateBooking } from '../../interfaces/booking'
import type { Bill, BillExtra, InvoiceSummary } from '@/interfaces/bill'
import { viewInvoicePdf } from '@/services/invoices';
import type { BookingDish } from '@/interfaces/bookingDish'
import type { Dish } from '@/interfaces/menu'
import * as APIBooking from "../../services/bookings";
import * as APIBilling from "../../services/bills";
import * as APIClient from "@/services/clients";
import * as APIBookingDishes from "@/services/bookingDishes";
import * as APIMenu from "@/services/menu";
import * as APIRoomPrices from "@/services/roomPrices";
import { useState, useEffect } from 'react';
import { Button } from 'flowbite-react';
import { RequestRoom } from '@/interfaces/room';

const ALL_ROOMS = ['A Fonte', 'O Carpinteiro', 'O Cuberto', 'O Faiado'];
import Link from 'next/link'
import { Client } from '@/interfaces/client';
import ClientComponent from '@/components/clients/clientComponent';
import DateComponent from '@/components/dates/dateComponent';
import { isValidEmailFormat, suggestEmailCorrection } from '@/utils/email';

function validateClientForCheckin(c: Client): string[] {
    const errors: string[] = [];

    if (!c.name?.trim()) errors.push('Nombre obligatorio');
    if (!c.firstSurname?.trim()) errors.push('Primer apellido obligatorio');

    const bd = c.birthdate ? new Date(c.birthdate) : null;
    if (!bd || isNaN(bd.getTime())) {
        errors.push('Fecha de nacimiento inválida');
    } else {
        const age = (Date.now() - bd.getTime()) / (365.25 * 24 * 3600 * 1000);
        const isSpanish = c.address?.country === 'ESP';
        if (age >= 18 || (age >= 14 && isSpanish)) {
            if (!c.document_type) errors.push('Tipo de documento obligatorio');
            if (!c.document_number?.trim()) errors.push('Número de documento obligatorio');
            if (['NIF', 'NIE'].includes(c.document_type) && !c.support_document?.trim())
                errors.push('Número de soporte obligatorio (NIF/NIE)');
            if (c.document_type === 'NIF' && !c.secondSurname?.trim())
                errors.push('Segundo apellido obligatorio con NIF');
        }
    }

    if (!c.address?.line?.trim()) errors.push('Dirección (calle) obligatoria');
    if (!String(c.address?.postalCode ?? '').trim()) errors.push('Código postal obligatorio');
    if (!c.address?.country?.trim()) errors.push('País obligatorio');
    if (!c.address?.location?.trim()) {
        errors.push('Municipio obligatorio');
    } else if (c.address?.country === 'ESP' && !/^\d{5}$/.test(String(c.address.location).trim())) {
        errors.push('Municipio: selecciona de la lista (código INE de 5 dígitos)');
    }

    if (!c.phone?.trim() && !c.other_phone?.trim() && !c.email?.trim())
        errors.push('Teléfono o email obligatorio');

    return errors;
}

export default function BookingPage() {
    const router = useRouter()
    const { query } = router
    const [booking, setBooking] = useState<Booking>();
    const [clients, setClients] = useState<Client[]>();
    const [billStatus, setBillStatus] = useState(200);
    const [showConfirmModal, setShowConfirmModal] = useState<'cancel' | 'delete' | null>(null);
    const [showCheckInModal, setShowCheckInModal] = useState(false);
    const [checkInLoading, setCheckInLoading] = useState(false);
    const [checkInDone, setCheckInDone] = useState(false);
    const [checkInError, setCheckInError] = useState<string | null>(null);
    const [showEditModal, setShowEditModal] = useState(false);
    const [editName, setEditName] = useState('');
    const [editSurname, setEditSurname] = useState('');
    const [editIdentifier, setEditIdentifier] = useState('');
    const [editCheckIn, setEditCheckIn] = useState('');
    const [editCheckOut, setEditCheckOut] = useState('');
    const [editPaymentType, setEditPaymentType] = useState('');
    const [editPlatformRef, setEditPlatformRef] = useState('');
    const [editNotes, setEditNotes] = useState('');
    const [editRooms, setEditRooms] = useState<RequestRoom[]>([]);
    const [editSelectedRoom, setEditSelectedRoom] = useState('');
    const [editPriceRoom, setEditPriceRoom] = useState('');
    const [editNumExtraBed, setEditNumExtraBed] = useState('');
    const [editPriceExtraBed, setEditPriceExtraBed] = useState('');
    const [editAvailability, setEditAvailability] = useState<Record<string, boolean>>({});

    // Cenas state
    const [cenas, setCenas] = useState<BookingDish[]>([]);
    const [menuDishes, setMenuDishes] = useState<Dish[]>([]);
    const [showAddCena, setShowAddCena] = useState(false);
    const [cenaDishId, setCenaDishId] = useState<number>(0);
    const [cenaPortionType, setCenaPortionType] = useState<'full' | 'half'>('full');
    const [cenaQuantity, setCenaQuantity] = useState(1);
    const [cenaDinnerDate, setCenaDinnerDate] = useState(new Date().toISOString().split('T')[0]);
    const [cenaLoading, setCenaLoading] = useState(false);

    // Billing modal state
    const [showBillModal, setShowBillModal] = useState(false);
    const [billTipo, setBillTipo] = useState<'personal' | 'empresa'>('personal');
    const [billName, setBillName] = useState('');
    const [billSurname, setBillSurname] = useState('');
    const [billDni, setBillDni] = useState('');
    const [billAddress, setBillAddress] = useState('');
    const [billConcepto, setBillConcepto] = useState('');
    const [billExtras, setBillExtras] = useState<BillExtra[]>([]);
    const [billEmail, setBillEmail] = useState('');
    const [billEmailError, setBillEmailError] = useState('');
    const [billEmailSuggestion, setBillEmailSuggestion] = useState<string | null>(null);
    const [billEnviarACliente, setBillEnviarACliente] = useState(false);
    const [billNombreEmpresa, setBillNombreEmpresa] = useState('');
    const [billCodigoPostalCiudad, setBillCodigoPostalCiudad] = useState('');
    const [billPais, setBillPais] = useState('España');
    const [billLoading, setBillLoading] = useState(false);
    const [billPreviewing, setBillPreviewing] = useState(false);
    const [billSuccess, setBillSuccess] = useState(false);
    const [billError, setBillError] = useState<string | null>(null);
    // Factura ya emitida de la reserva (GH-197): no se vuelve a emitir, se ve o se reenvía
    const [invoice, setInvoice] = useState<InvoiceSummary | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);

    useEffect(() => {
        if (query.id === undefined || typeof query.id !== "string") return;
        APIBooking.getBookingById(query.id).then(setBooking).catch(console.log);
        APIClient.getClientsByBookingId(query.id).then(setClients).catch(console.log);
        APIBookingDishes.getBookingDishes(query.id).then(setCenas).catch(console.log);
        APIMenu.getDishes().then(setMenuDishes).catch(console.log);
        APIBilling.getInvoiceForBooking(query.id).then(setInvoice).catch(console.log);
    }, [query.id]);

    async function handleViewInvoice() {
        if (!invoice) return;
        try {
            const blob = await viewInvoicePdf(invoice.invoiceNumber);
            window.open(URL.createObjectURL(blob), '_blank');
        } catch (e: any) {
            alert(`Error: ${e.message}`);
        }
    }

    async function loadCenas() {
        if (typeof query.id === "string") {
            APIBookingDishes.getBookingDishes(query.id).then(setCenas);
        }
    }

    async function handleAddCena() {
        if (!cenaDishId || typeof query.id !== 'string') return;
        setCenaLoading(true);
        await APIBookingDishes.addBookingDish(query.id, { dish_id: cenaDishId, portion_type: cenaPortionType, quantity: cenaQuantity, dinner_date: cenaDinnerDate });
        setCenaLoading(false);
        setShowAddCena(false);
        setCenaDishId(0);
        setCenaQuantity(1);
        setCenaPortionType('full');
        loadCenas();
    }

    async function handleRemoveCena(bookingDishId: number) {
        if (typeof query.id !== 'string') return;
        await APIBookingDishes.removeBookingDish(query.id, bookingDishId);
        loadCenas();
    }

    function openBillModal() {
        if (!booking) return;
        setBillTipo('personal');
        setBillName(booking.name);
        setBillSurname([booking.surname, booking.surname2].filter(Boolean).join(' '));
        setBillDni(booking.identifier);
        setBillAddress('');
        setBillConcepto('');
        // Pre-añadir cenas como un extra si hay pedidas
        const totalCenas = cenas.reduce((sum, c) => sum + Number(c.price) * c.quantity, 0);
        setBillExtras(totalCenas > 0 ? [{ descripcion: 'Cenas', precio: Math.round(totalCenas * 100) / 100, iva: 10 }] : []);
        setBillEmail(clients?.[0]?.email ?? '');
        setBillEnviarACliente(false);
        setBillNombreEmpresa('');
        setBillCodigoPostalCiudad('');
        setBillPais('España');
        setBillSuccess(false);
        setBillError(null);
        setShowBillModal(true);
    }

    function addExtra() {
        setBillExtras(prev => [...prev, { descripcion: '', precio: 0, iva: 10 }]);
    }

    function updateExtra(index: number, field: keyof BillExtra, value: string | number) {
        setBillExtras(prev => prev.map((e, i) => i === index ? { ...e, [field]: value } : e));
    }

    function removeExtra(index: number) {
        setBillExtras(prev => prev.filter((_, i) => i !== index));
    }

    function buildBillPayload(): Bill | null {
        if (!booking) return null;
        return {
            bookingId: Number(booking.booking_id),
            tipo: billTipo,
            nombre: billName,
            apellidos: billSurname,
            dni: billDni,
            email: billEmail,
            enviarACliente: billEnviarACliente,
            nombreEmpresa: billTipo === 'empresa' ? billNombreEmpresa || undefined : undefined,
            codigoPostalCiudad: billTipo === 'empresa' ? billCodigoPostalCiudad || undefined : undefined,
            pais: billTipo === 'empresa' ? billPais || undefined : undefined,
            direccion: billAddress || undefined,
            concepto: billConcepto || undefined,
            extras: billExtras.filter(e => e.descripcion.trim() !== ''),
        };
    }

    function validateBillEmail(): boolean {
        if (billEmail.trim() && !isValidEmailFormat(billEmail)) {
            setBillEmailError('Formato de email no válido');
            return false;
        }
        setBillEmailError('');
        return true;
    }

    async function handlePreviewBill() {
        if (!validateBillEmail()) return;
        const bill = buildBillPayload();
        if (!bill) return;
        setBillPreviewing(true);
        setBillError(null);
        try {
            const blob = await APIBilling.previewBill(bill);
            const url = URL.createObjectURL(blob);
            window.open(url, '_blank');
        } catch (err: any) {
            setBillError(err.message);
        } finally {
            setBillPreviewing(false);
        }
    }

    async function handleCreateBill() {
        if (!validateBillEmail()) return;
        const bill = buildBillPayload();
        if (!bill) return;
        setBillLoading(true);
        setBillError(null);
        try {
            const result = await APIBilling.createBill(bill);
            if (result.ok) {
                setInvoice(result.invoice);
                setBillSuccess(true);
            } else {
                // 409: la reserva ya tenía factura; se muestra la existente
                if (result.invoice) setInvoice(result.invoice);
                setBillError(result.message);
            }
        } catch (err: any) {
            setBillError(err.message ?? 'No se ha podido emitir la factura');
        } finally {
            setBillLoading(false);
        }
    }

    function registerCheckIn() {
        setCheckInDone(false);
        setCheckInError(null);
        setShowCheckInModal(true);
    }

    async function handleConfirmCheckIn() {
        if (typeof query.id !== 'string') return;
        setCheckInLoading(true);
        setCheckInError(null);
        const res = await APIBooking.postRegisterCheckIn(query.id);
        setCheckInLoading(false);
        if (res.status === 204) {
            setCheckInDone(true);
        } else {
            setCheckInError('Error al registrar el check-in. Comprueba que todos los huéspedes tienen los datos completos.');
        }
    }

    async function handleDownloadXml() {
        const fecha = new Date().toISOString().split('T')[0];
        try {
            const blob = await APIBooking.downloadCheckInXml(fecha);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `checkin_${fecha}.xml`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            APIBooking.sendCheckInXmlByEmail(fecha).catch(err =>
                console.error('[sendCheckInEmail]', err)
            );
        } catch (err: any) {
            console.error('[downloadXml]', err);
        }
    }


    function openEditModal() {
        if (!booking) return;
        setEditName(booking.name);
        setEditSurname(booking.surname);
        setEditIdentifier(booking.identifier);
        const ci = new Date(booking.check_in).toISOString().split('T')[0];
        const co = new Date(booking.check_out).toISOString().split('T')[0];
        setEditCheckIn(ci);
        setEditCheckOut(co);
        setEditPaymentType(booking.payment_type ?? 'OTRO');
        setEditPlatformRef(booking.other_platform_reference ?? '');
        setEditNotes(booking.notes ?? '');
        setEditRooms(booking.rooms.map(r => ({
            habitacion: r.name,
            precio: r.price,
            supletorias: r.extra_beds ?? 0,
            precioSupletoria: r.price_extra_bed ?? 0,
        })));
        setEditSelectedRoom('');
        setEditPriceRoom('');
        setEditNumExtraBed('');
        setEditPriceExtraBed('');
        APIBooking.getRoomsAvailability(ci, co, booking.booking_id).then(setEditAvailability);
        setShowEditModal(true);
    }

    async function handleEditRoomChange(room: string) {
        setEditSelectedRoom(room);
        if (!room || !editCheckIn) return;
        const priceResult = await APIRoomPrices.getPriceForRoom(room, editCheckIn);
        if (priceResult) {
            setEditPriceRoom(String(priceResult.price));
            if (parseInt(editNumExtraBed) > 0 && priceResult.priceExtraBed) {
                setEditPriceExtraBed(String(priceResult.priceExtraBed));
            }
        }
    }

    function addEditRoom() {
        if (!editSelectedRoom || !editPriceRoom || parseFloat(editPriceRoom) <= 0) return;
        const extraBeds = parseInt(editNumExtraBed) || 0;
        setEditRooms(prev => [...prev, {
            habitacion: editSelectedRoom,
            precio: parseFloat(editPriceRoom),
            supletorias: extraBeds,
            precioSupletoria: extraBeds > 0 ? parseFloat(editPriceExtraBed) || 0 : 0,
        }]);
        setEditSelectedRoom('');
        setEditPriceRoom('');
        setEditNumExtraBed('');
        setEditPriceExtraBed('');
    }

    function removeEditRoom(index: number) {
        setEditRooms(prev => prev.filter((_, i) => i !== index));
    }

    async function handleUpdate() {
        if (!query.id || typeof query.id !== 'string') return;
        const update: RequestUpdateBooking = {
            nombre: editName,
            apellidos: editSurname,
            dni: editIdentifier,
            checkInDate: editCheckIn,
            checkOutDate: editCheckOut,
            tipo_pago: editPaymentType,
            referenciaOtraPlataforma: editPlatformRef,
            notes: editNotes || null,
            habitaciones: editRooms,
        };
        const status = await APIBooking.updateBooking(query.id, update);
        if (status === 200) {
            const updated = await APIBooking.getBookingById(query.id);
            setBooking(updated);
        }
        setShowEditModal(false);
    }

    async function handleCancel() {
        if (query.id && typeof query.id === "string") {
            await APIBooking.cancelBooking(query.id);
            router.push('/');
        }
    }

    async function handleDelete() {
        if (query.id && typeof query.id === "string") {
            setActionError(null);
            const status = await APIBooking.deleteBooking(query.id);
            if (status === 409) {
                setActionError('La reserva tiene una factura emitida y no se puede eliminar. Puedes cancelarla.');
                return;
            }
            if (status >= 400) {
                setActionError(`No se ha podido eliminar la reserva (error ${status}).`);
                return;
            }
            router.push('/');
        }
    }

    const inputClass = "rounded w-full border border-gray-light p-1 text-sm text-gray-dark";
    const labelClass = "text-xs text-gray uppercase tracking-wide block mb-1";

    return (
        <>
            <Navbar />
            <div id="titulo" className='px-4 md:px-5'>
                <h1 className='relative text-xl text-green text-opacity-75 font-semibold'>Reserva: {booking?.confirmation_number}</h1>
            </div>
            <div id="datos-reserva" className='mt-5 px-4 md:px-10 flex flex-col gap-4'>

                {/* Datos personales y fechas */}
                <section className="border border-gray-light rounded-lg p-4">
                    <h2 className="text-xs text-gray uppercase tracking-wide font-semibold mb-3">Datos de la reserva</h2>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                        <div>
                            <p className="text-xs text-gray uppercase tracking-wide">Nombre</p>
                            <p className="text-gray-dark font-medium">{booking?.name || '—'}</p>
                        </div>
                        <div>
                            <p className="text-xs text-gray uppercase tracking-wide">Apellidos</p>
                            <p className="text-gray-dark font-medium">{booking?.surname || '—'}</p>
                        </div>
                        <div>
                            <p className="text-xs text-gray uppercase tracking-wide">DNI</p>
                            <p className="text-gray-dark font-medium">{booking?.identifier || '—'}</p>
                        </div>
                        <DateComponent label="Check-in" date={booking ? booking.check_in : new Date()} />
                        <DateComponent label="Check-out" date={booking ? booking.check_out : new Date()} />
                        <div>
                            <p className="text-xs text-gray uppercase tracking-wide">Tipo de pago</p>
                            <p className="text-gray-dark font-medium">{booking?.payment_type || '—'}</p>
                        </div>
                        {booking?.other_platform_reference && (
                            <div>
                                <p className="text-xs text-gray uppercase tracking-wide">Código otra plataforma</p>
                                <p className="text-gray-dark font-medium">{booking.other_platform_reference}</p>
                            </div>
                        )}
                        {booking?.notes && (
                            <div className="col-span-2 md:col-span-3">
                                <p className="text-xs text-gray uppercase tracking-wide">Notas</p>
                                <p className="text-gray-dark font-medium">{booking.notes}</p>
                            </div>
                        )}
                    </div>
                </section>

                {/* Habitaciones */}
                <section className="border border-gray-light rounded-lg p-4">
                    <h2 className="text-xs text-gray uppercase tracking-wide font-semibold mb-3">Habitaciones</h2>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {booking?.rooms.map(r => <RoomComponent key={r.name} room={r} />)}
                    </div>
                </section>

                {/* Huéspedes */}
                <section className="border border-gray-light rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-xs text-gray uppercase tracking-wide font-semibold">Huéspedes</h2>
                        <Link className='inline-flex items-center gap-1 rounded-full bg-green bg-opacity-50 text-gray-dark text-opacity-75 px-3 py-1 text-xs font-semibold' href={"/client/new-client?booking_id=" + booking?.booking_id}>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" className="w-4 h-4">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v6m3-3H9m12 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                            </svg>
                            Añadir
                        </Link>
                    </div>
                    {clients && booking ? clients.map(client => (
                        <ClientComponent key={client.client_id} client={{ ...client, booking_id: booking.booking_id }} />
                    )) : <p className="text-xs text-gray">Sin huéspedes registrados</p>}
                </section>

                {/* Cenas */}
                <section className="border border-gray-light rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div>
                            <h2 className="text-xs text-gray uppercase tracking-wide font-semibold">Cenas</h2>
                            {cenas.length > 0 && (
                                <p className="text-xs text-gray mt-0.5">
                                    Total: <span className="font-semibold text-gray-dark">
                                        {cenas.reduce((s, c) => s + Number(c.price) * c.quantity, 0).toFixed(2)} €
                                    </span>
                                </p>
                            )}
                        </div>
                        <button
                            onClick={() => setShowAddCena(true)}
                            className="inline-flex items-center gap-1 rounded-full bg-green bg-opacity-50 text-gray-dark text-opacity-75 px-3 py-1 text-xs font-semibold"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" className="w-4 h-4">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v6m3-3H9m12 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                            </svg>
                            Añadir
                        </button>
                    </div>
                    {cenas.length === 0 ? (
                        <p className="text-xs text-gray">Sin cenas registradas</p>
                    ) : (
                        <div className="flex flex-col gap-2">
                            {cenas.map(c => (
                                <div key={c.booking_dish_id} className="flex items-center justify-between border border-gray-light rounded-lg px-3 py-2">
                                    <div>
                                        <p className="text-sm text-gray-dark font-medium">{c.dish_name}</p>
                                        <p className="text-xs text-gray">
                                            {c.portion_type === 'half' ? 'Media ración' : 'Ración'} · x{c.quantity} · {Number(c.price).toFixed(2)} €/ud
                                        </p>
                                        <p className="text-xs text-gray">
                                            Noche: {new Date(c.dinner_date).toLocaleDateString('es-ES')}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <p className="text-sm font-semibold text-gray-dark">{(Number(c.price) * c.quantity).toFixed(2)} €</p>
                                        <button
                                            onClick={() => handleRemoveCena(c.booking_dish_id)}
                                            className="text-xs text-orange font-semibold px-2"
                                        >✕</button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>

            </div>
            {invoice && (
                <div className="mt-5 mx-4 md:mx-5 border border-green rounded-lg p-3 text-sm text-gray-dark">
                    <span className="font-semibold">Facturada:</span> factura {invoice.invoiceNumber} · {invoice.total.toFixed(2)} € · {invoice.recipient}
                </div>
            )}
            {actionError && (
                <p className="mt-3 mx-4 md:mx-5 text-sm text-orange">{actionError}</p>
            )}
            <div id="botones" className='mt-5 mb-10 px-4 md:px-5 flex flex-wrap gap-3'>
                <Button className='rounded-full bg-green bg-opacity-50 text-gray-dark text-opacity-75' onClick={registerCheckIn}>Registrar CheckIn</Button>
                {invoice ? (
                    <Button className='rounded-full bg-green bg-opacity-50 text-gray-dark text-opacity-75' onClick={handleViewInvoice}>Ver Factura</Button>
                ) : (
                    <Button className='rounded-full bg-green bg-opacity-50 text-gray-dark text-opacity-75' onClick={openBillModal}>Generar Factura</Button>
                )}
                <Button className='rounded-full bg-blue bg-opacity-50 text-gray-dark text-opacity-75' onClick={openEditModal}>Editar Reserva</Button>
                <Button className='rounded-full bg-yellow bg-opacity-50 text-gray-dark text-opacity-75' onClick={() => setShowConfirmModal('cancel')}>Cancelar Reserva</Button>
                <Button className='rounded-full bg-orange bg-opacity-50 text-gray-dark text-opacity-75' onClick={() => setShowConfirmModal('delete')}>Eliminar Reserva</Button>
            </div>

            {/* Modal añadir cena */}
            {showAddCena && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50">
                    <div className="bg-white p-6 rounded-xl shadow-lg w-full max-w-sm mx-4">
                        <h2 className="text-lg font-semibold mb-4 text-gray-dark">Añadir cena</h2>
                        <div className="flex flex-col gap-3">
                            <div>
                                <label className="text-xs text-gray uppercase tracking-wide block mb-1">Plato</label>
                                <select
                                    className="rounded w-full border border-gray-light px-3 py-2 text-sm text-gray-dark"
                                    value={cenaDishId}
                                    onChange={e => setCenaDishId(parseInt(e.target.value))}
                                >
                                    <option value={0}>Seleccionar plato...</option>
                                    {menuDishes.map(d => (
                                        <option key={d.dish_id} value={d.dish_id}>{d.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="text-xs text-gray uppercase tracking-wide block mb-1">Tipo de ración</label>
                                <select
                                    className="rounded w-full border border-gray-light px-3 py-2 text-sm text-gray-dark"
                                    value={cenaPortionType}
                                    onChange={e => setCenaPortionType(e.target.value as 'full' | 'half')}
                                >
                                    <option value="full">Ración entera</option>
                                    <option value="half">Media ración</option>
                                </select>
                            </div>
                            <div>
                                <label className="text-xs text-gray uppercase tracking-wide block mb-1">Cantidad</label>
                                <input
                                    className="rounded w-full border border-gray-light px-3 py-2 text-sm text-gray-dark"
                                    type="number" min={1} value={cenaQuantity}
                                    onChange={e => setCenaQuantity(parseInt(e.target.value) || 1)}
                                />
                            </div>
                            <div>
                                <label className="text-xs text-gray uppercase tracking-wide block mb-1">Noche de la cena</label>
                                <input
                                    className="rounded w-full border border-gray-light px-3 py-2 text-sm text-gray-dark"
                                    type="date" value={cenaDinnerDate}
                                    onChange={e => setCenaDinnerDate(e.target.value)}
                                />
                            </div>
                            {cenaDishId > 0 && (() => {
                                const d = menuDishes.find(x => x.dish_id === cenaDishId);
                                const price = cenaPortionType === 'half' ? (d?.price_half ?? d?.price_full) : d?.price_full;
                                return <p className="text-sm text-gray-dark">Precio: <span className="font-semibold">{Number(price ?? 0).toFixed(2)} €</span></p>;
                            })()}
                        </div>
                        <div className="flex justify-end gap-3 mt-5">
                            <button className="rounded-full bg-gray-light px-5 py-2 text-sm font-semibold text-gray-dark" onClick={() => setShowAddCena(false)}>Cancelar</button>
                            <button
                                className="rounded-full bg-green bg-opacity-50 px-5 py-2 text-sm font-semibold text-gray-dark disabled:opacity-40"
                                onClick={handleAddCena}
                                disabled={!cenaDishId || cenaLoading}
                            >
                                {cenaLoading ? 'Guardando...' : 'Añadir'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de facturación */}
            {showBillModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-start z-50 overflow-y-auto py-8">
                    <div className="bg-white p-6 rounded-xl shadow-lg w-full max-w-lg mx-4">
                        <h2 className="text-xl font-semibold mb-4 text-gray-dark">Generar Factura</h2>

                        {billSuccess ? (
                            <div className="text-center py-6">
                                <p className="text-green font-semibold text-lg mb-4">Factura {invoice?.invoiceNumber} emitida correctamente</p>
                                <Button className='bg-gray-light text-gray-dark text-opacity-75' onClick={() => setShowBillModal(false)}>Cerrar</Button>
                            </div>
                        ) : (
                            <>
                                <section className="mb-4">
                                    {/* Selector de tipo */}
                                    <div className="flex gap-2 mb-4">
                                        <button
                                            onClick={() => setBillTipo('personal')}
                                            className={`flex-1 rounded-full py-2 text-sm font-semibold border transition-colors ${billTipo === 'personal' ? 'bg-green bg-opacity-50 border-green text-gray-dark' : 'bg-white border-gray-light text-gray'}`}
                                        >
                                            Particular
                                        </button>
                                        <button
                                            onClick={() => setBillTipo('empresa')}
                                            className={`flex-1 rounded-full py-2 text-sm font-semibold border transition-colors ${billTipo === 'empresa' ? 'bg-green bg-opacity-50 border-green text-gray-dark' : 'bg-white border-gray-light text-gray'}`}
                                        >
                                            Empresa
                                        </button>
                                    </div>

                                    <h3 className="text-xs text-gray uppercase tracking-wide font-semibold mb-3">Datos de facturación</h3>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        {billTipo === 'empresa' && (
                                            <div className="sm:col-span-2">
                                                <label className={labelClass}>Nombre de la empresa</label>
                                                <input className={inputClass} value={billNombreEmpresa} onChange={e => setBillNombreEmpresa(e.target.value)} placeholder="PICHIN SA" />
                                            </div>
                                        )}
                                        <div>
                                            <label className={labelClass}>{billTipo === 'empresa' ? 'Nombre contacto' : 'Nombre'}</label>
                                            <input className={inputClass} value={billName} onChange={e => setBillName(e.target.value)} />
                                        </div>
                                        <div>
                                            <label className={labelClass}>{billTipo === 'empresa' ? 'Apellidos contacto' : 'Apellidos'}</label>
                                            <input className={inputClass} value={billSurname} onChange={e => setBillSurname(e.target.value)} />
                                        </div>
                                        <div>
                                            <label className={labelClass}>NIF / DNI</label>
                                            <input className={inputClass} value={billDni} onChange={e => setBillDni(e.target.value)} />
                                        </div>
                                        <div>
                                            <label className={labelClass}>Dirección{billTipo === 'personal' ? ' (opcional)' : ''}</label>
                                            <input className={inputClass} value={billAddress} onChange={e => setBillAddress(e.target.value)} placeholder="Calle, número..." />
                                        </div>
                                        {billTipo === 'empresa' && (
                                            <>
                                                <div>
                                                    <label className={labelClass}>Código postal y ciudad</label>
                                                    <input className={inputClass} value={billCodigoPostalCiudad} onChange={e => setBillCodigoPostalCiudad(e.target.value)} placeholder="15297 A Coruña" />
                                                </div>
                                                <div>
                                                    <label className={labelClass}>País</label>
                                                    <input className={inputClass} value={billPais} onChange={e => setBillPais(e.target.value)} />
                                                </div>
                                            </>
                                        )}
                                        <div className="sm:col-span-2">
                                            <label className={labelClass}>Email destinatario</label>
                                            <input className={inputClass} type="email" value={billEmail}
                                                onChange={e => {
                                                    setBillEmail(e.target.value);
                                                    setBillEmailError('');
                                                    setBillEmailSuggestion(suggestEmailCorrection(e.target.value));
                                                }} placeholder="email@ejemplo.com" />
                                            {billEmailError && <p className="text-xs text-orange mt-1">{billEmailError}</p>}
                                            {!billEmailError && billEmailSuggestion && (
                                                <p className="text-xs text-orange mt-1">
                                                    ¿Quisiste decir{' '}
                                                    <button type="button" className="underline" onClick={() => { setBillEmail(billEmailSuggestion); setBillEmailSuggestion(null); }}>
                                                        {billEmailSuggestion}
                                                    </button>?
                                                </p>
                                            )}
                                            <label className="flex items-center gap-2 mt-2 text-xs text-gray-dark">
                                                <input
                                                    type="checkbox"
                                                    checked={billEnviarACliente}
                                                    onChange={e => setBillEnviarACliente(e.target.checked)}
                                                />
                                                Enviar también al cliente
                                            </label>
                                            <p className="text-xs text-gray mt-1">
                                                {billEnviarACliente
                                                    ? 'Se enviará al cliente con copia (CC) a casademirandaezaro@gmail.com'
                                                    : 'Se enviará solo a casademirandaezaro@gmail.com'}
                                            </p>
                                        </div>
                                        <div className="sm:col-span-2">
                                            <label className={labelClass}>Concepto (opcional)</label>
                                            <input className={inputClass} value={billConcepto} onChange={e => setBillConcepto(e.target.value)} placeholder="Ej: Alojamiento vacacional en Casa de Miranda" />
                                        </div>
                                    </div>
                                </section>

                                <section className="mb-4">
                                    <div className="flex items-center justify-between mb-3">
                                        <h3 className="text-xs text-gray uppercase tracking-wide font-semibold">Extras</h3>
                                        <button
                                            onClick={addExtra}
                                            className="text-xs rounded-full bg-gray-light px-3 py-1 text-gray-dark font-semibold"
                                        >
                                            + Añadir extra
                                        </button>
                                    </div>
                                    {billExtras.length === 0 ? (
                                        <p className="text-xs text-gray">Sin extras</p>
                                    ) : (
                                        <div className="space-y-2">
                                            {billExtras.map((extra, i) => (
                                                <div key={i} className="flex gap-2 items-center">
                                                    <input
                                                        className="flex-1 rounded border border-gray-light p-1 text-sm text-gray-dark"
                                                        placeholder="Descripción"
                                                        value={extra.descripcion}
                                                        onChange={e => updateExtra(i, 'descripcion', e.target.value)}
                                                    />
                                                    <input
                                                        className="w-24 rounded border border-gray-light p-1 text-sm text-gray-dark text-right"
                                                        placeholder="Precio €"
                                                        type="number"
                                                        min="0"
                                                        step="0.01"
                                                        value={extra.precio}
                                                        onChange={e => updateExtra(i, 'precio', parseFloat(e.target.value) || 0)}
                                                    />
                                                    <select
                                                        className="w-20 rounded border border-gray-light p-1 text-sm text-gray-dark"
                                                        title="IVA"
                                                        value={extra.iva ?? 10}
                                                        onChange={e => updateExtra(i, 'iva', Number(e.target.value))}
                                                    >
                                                        <option value={10}>10 %</option>
                                                        <option value={21}>21 %</option>
                                                    </select>
                                                    <button
                                                        onClick={() => removeExtra(i)}
                                                        className="text-orange text-xs font-semibold px-2"
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </section>

                                <p className="text-xs text-gray mt-4">
                                    Una vez emitida, la factura no se puede modificar ni volver a emitir. Revisa la vista previa antes de confirmar.
                                </p>
                                {billError && (
                                    <p className="text-sm text-orange mt-3">{billError}</p>
                                )}
                                <div className="flex justify-end gap-3 mt-5 flex-wrap">
                                    <Button className='bg-gray-light text-gray-dark text-opacity-75' onClick={() => setShowBillModal(false)}>Cancelar</Button>
                                    <Button
                                        className='bg-gray-light text-gray-dark text-opacity-75'
                                        onClick={handlePreviewBill}
                                        disabled={billPreviewing || billLoading}
                                    >
                                        {billPreviewing ? 'Cargando...' : 'Vista previa'}
                                    </Button>
                                    <Button
                                        className='bg-green bg-opacity-50 text-gray-dark text-opacity-75'
                                        onClick={handleCreateBill}
                                        disabled={billLoading || billPreviewing}
                                    >
                                        {billLoading ? 'Generando...' : 'Confirmar y enviar'}
                                    </Button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Modal de edición */}
            {showEditModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50">
                    <div className="bg-white p-6 rounded-xl shadow-lg w-full max-w-lg">
                        <h2 className="text-xl font-semibold mb-4 text-gray-dark">Editar Reserva</h2>
                        {invoice && (
                            <p className="text-sm text-orange mb-3">
                                Esta reserva tiene la factura {invoice.invoiceNumber} emitida. Los cambios no modifican la factura; si su importe era incorrecto, habrá que rectificarla.
                            </p>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="text-gray-dark text-sm">Nombre</label>
                                <input className="rounded w-full border border-gray-light p-1 text-sm" value={editName} onChange={e => setEditName(e.target.value)} />
                            </div>
                            <div>
                                <label className="text-gray-dark text-sm">Apellidos</label>
                                <input className="rounded w-full border border-gray-light p-1 text-sm" value={editSurname} onChange={e => setEditSurname(e.target.value)} />
                            </div>
                            <div>
                                <label className="text-gray-dark text-sm">DNI</label>
                                <input className="rounded w-full border border-gray-light p-1 text-sm" value={editIdentifier} onChange={e => setEditIdentifier(e.target.value)} />
                            </div>
                            <div>
                                <label className="text-gray-dark text-sm">Tipo de pago</label>
                                <select className="rounded w-full border border-gray-light p-1 text-sm" value={editPaymentType} onChange={e => setEditPaymentType(e.target.value)}>
                                    <option value="EFECTIVO">Efectivo</option>
                                    <option value="TARJETA">Tarjeta</option>
                                    <option value="BIZUM">Bizum</option>
                                    <option value="TRANSFERENCIA">Transferencia</option>
                                    <option value="OTRO">Otro</option>
                                </select>
                            </div>
                            <div>
                                <label className="text-gray-dark text-sm">Fecha check-in</label>
                                <input className="rounded w-full border border-gray-light p-1 text-sm" type="date" value={editCheckIn} onChange={e => {
                                    setEditCheckIn(e.target.value);
                                    if (editCheckOut) APIBooking.getRoomsAvailability(e.target.value, editCheckOut, query.id as string).then(setEditAvailability);
                                }} />
                            </div>
                            <div>
                                <label className="text-gray-dark text-sm">Fecha check-out</label>
                                <input className="rounded w-full border border-gray-light p-1 text-sm" type="date" value={editCheckOut} onChange={e => {
                                    setEditCheckOut(e.target.value);
                                    if (editCheckIn) APIBooking.getRoomsAvailability(editCheckIn, e.target.value, query.id as string).then(setEditAvailability);
                                }} />
                            </div>
                            <div className="col-span-2">
                                <label className="text-gray-dark text-sm">Código otra plataforma</label>
                                <input className="rounded w-full border border-gray-light p-1 text-sm" value={editPlatformRef} onChange={e => setEditPlatformRef(e.target.value)} />
                            </div>
                            <div className="col-span-2">
                                <label className="text-gray-dark text-sm">Notas</label>
                                <textarea
                                    className="rounded w-full border border-gray-light p-1 text-sm resize-none"
                                    rows={2}
                                    maxLength={200}
                                    value={editNotes}
                                    onChange={e => setEditNotes(e.target.value)}
                                    placeholder="Ej: llegada a las 14:00, camas individuales..."
                                />
                                <p className="text-xs text-gray text-right">{editNotes.length}/200</p>
                            </div>
                        </div>

                        {/* Habitaciones */}
                        <div className="mt-4">
                            <h3 className={labelClass}>Habitaciones</h3>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2 items-end">
                                <div>
                                    <label className={labelClass}>Habitación</label>
                                    <select className="rounded w-full border border-gray-light p-1 text-sm text-gray-dark" value={editSelectedRoom} onChange={e => handleEditRoomChange(e.target.value)}>
                                        <option value="">-- Selecciona --</option>
                                        {ALL_ROOMS.map(r => (
                                            <option key={r} value={r} disabled={editAvailability[r] === false && !editRooms.some(er => er.habitacion === r)}>
                                                {r}{editAvailability[r] === false && !editRooms.some(er => er.habitacion === r) ? ' (no disponible)' : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className={labelClass}>Precio (€)</label>
                                    <input className={inputClass} type="number" min="0" step="0.01" value={editPriceRoom} onChange={e => setEditPriceRoom(e.target.value)} disabled={!editSelectedRoom} />
                                </div>
                                <div>
                                    <label className={labelClass}>Supletorias</label>
                                    <input className={inputClass} type="number" min="0" value={editNumExtraBed} onChange={async e => {
                                        setEditNumExtraBed(e.target.value);
                                        const n = parseInt(e.target.value) || 0;
                                        if (n > 0 && editSelectedRoom && editCheckIn) {
                                            const result = await APIRoomPrices.getPriceForRoom(editSelectedRoom, editCheckIn);
                                            if (result?.priceExtraBed) setEditPriceExtraBed(String(result.priceExtraBed));
                                        } else if (n === 0) {
                                            setEditPriceExtraBed('');
                                        }
                                    }} disabled={!editSelectedRoom} />
                                </div>
                                <div>
                                    <label className={labelClass}>Precio supletoria</label>
                                    <input className={inputClass} type="number" min="0" step="0.01" value={editPriceExtraBed} onChange={e => setEditPriceExtraBed(e.target.value)} disabled={!editSelectedRoom} />
                                </div>
                            </div>
                            <button type="button" onClick={addEditRoom} disabled={!editSelectedRoom || !editPriceRoom || parseFloat(editPriceRoom) <= 0}
                                className="mt-2 inline-flex items-center gap-1 rounded-full bg-green bg-opacity-50 px-3 py-1 text-xs font-semibold text-gray-dark disabled:opacity-40">
                                + Añadir habitación
                            </button>
                            {editRooms.length > 0 ? (
                                <div className="mt-2 flex flex-col gap-1">
                                    {editRooms.map((r, i) => (
                                        <div key={i} className="flex items-center justify-between border border-gray-light rounded-lg px-3 py-2">
                                            <div>
                                                <p className="text-sm text-gray-dark font-medium">{r.habitacion}</p>
                                                <p className="text-xs text-gray">{Number(r.precio).toFixed(2)} € {r.supletorias > 0 ? `· ${r.supletorias} supletoria(s)` : ''}</p>
                                            </div>
                                            <button type="button" onClick={() => removeEditRoom(i)} className="text-orange text-xs font-semibold px-2">✕</button>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="mt-2 text-xs text-gray">Sin habitaciones</p>
                            )}
                        </div>

                        <div className="flex justify-end gap-3 mt-5">
                            <Button className='bg-gray-light text-gray-dark text-opacity-75' onClick={() => setShowEditModal(false)}>Cancelar</Button>
                            <Button className='bg-green bg-opacity-50 text-gray-dark text-opacity-75' onClick={handleUpdate}>Guardar</Button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal check-in */}
            {showCheckInModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50">
                    <div className="bg-white p-6 rounded-xl shadow-lg w-full max-w-md mx-4">
                        {checkInDone ? (
                            <>
                                <h2 className="text-xl font-semibold mb-2 text-green">Check-in registrado</h2>
                                <p className="text-sm text-gray mb-5">Descarga el XML del día para subirlo al portal del Ministerio.</p>
                                <div className="flex justify-end gap-3">
                                    <button className="rounded-full bg-gray-light px-5 py-2 text-sm font-semibold text-gray-dark" onClick={() => setShowCheckInModal(false)}>Cerrar</button>
                                    <button className="rounded-full bg-green bg-opacity-50 px-5 py-2 text-sm font-semibold text-gray-dark" onClick={handleDownloadXml}>Descargar XML del día</button>
                                </div>
                            </>
                        ) : (
                            <>
                                <h2 className="text-xl font-semibold mb-4 text-gray-dark">Confirmar Check-In</h2>
                                <div className="mb-4 text-sm text-gray-dark space-y-1">
                                    <p><span className="text-gray">Entrada: </span>{booking && new Date(booking.check_in).toLocaleDateString('es-ES')}</p>
                                    <p><span className="text-gray">Salida: </span>{booking && new Date(booking.check_out).toLocaleDateString('es-ES')}</p>
                                </div>
                                <h3 className="text-xs text-gray uppercase tracking-wide font-semibold mb-2">Huéspedes</h3>
                                {clients && clients.length > 0 ? (() => {
                                    const hasErrors = clients.some(c => validateClientForCheckin(c).length > 0);
                                    return (
                                        <>
                                            <ul className="mb-3 space-y-2 max-h-64 overflow-y-auto">
                                                {clients.map(c => {
                                                    const errs = validateClientForCheckin(c);
                                                    return (
                                                        <li key={c.client_id} className={`rounded-lg px-3 py-2 text-sm ${errs.length > 0 ? 'border border-orange bg-orange bg-opacity-5' : 'bg-gray-light bg-opacity-30'}`}>
                                                            <div className="flex items-start justify-between gap-2">
                                                                <div>
                                                                    <p className="font-semibold text-gray-dark">{c.name} {c.firstSurname} {c.secondSurname}</p>
                                                                    <p className="text-xs text-gray">{c.document_type} · {c.document_number}</p>
                                                                    {errs.length > 0 && (
                                                                        <ul className="mt-1 space-y-0.5">
                                                                            {errs.map((e, i) => <li key={i} className="text-xs text-orange">· {e}</li>)}
                                                                        </ul>
                                                                    )}
                                                                </div>
                                                                <Link href={`/client/update-client/${c.client_id}`} className="text-xs text-gray underline shrink-0 mt-0.5">Editar</Link>
                                                            </div>
                                                        </li>
                                                    );
                                                })}
                                            </ul>
                                            {hasErrors && <p className="text-xs text-orange mb-3">Corrige los campos marcados antes de confirmar.</p>}
                                            {checkInError && <p className="text-sm text-orange mb-3">{checkInError}</p>}
                                            <div className="flex justify-end gap-3">
                                                <button className="rounded-full bg-gray-light px-5 py-2 text-sm font-semibold text-gray-dark" onClick={() => { setShowCheckInModal(false); setCheckInError(null); }} disabled={checkInLoading}>Cancelar</button>
                                                <button
                                                    className="rounded-full bg-green bg-opacity-50 px-5 py-2 text-sm font-semibold text-gray-dark disabled:opacity-40"
                                                    onClick={handleConfirmCheckIn}
                                                    disabled={checkInLoading || hasErrors}
                                                >
                                                    {checkInLoading ? 'Registrando...' : 'Confirmar'}
                                                </button>
                                            </div>
                                        </>
                                    );
                                })() : (
                                    <>
                                        <p className="text-sm text-orange mb-4">No hay huéspedes registrados en esta reserva.</p>
                                        {checkInError && <p className="text-sm text-orange mb-3">{checkInError}</p>}
                                        <div className="flex justify-end">
                                            <button className="rounded-full bg-gray-light px-5 py-2 text-sm font-semibold text-gray-dark" onClick={() => setShowCheckInModal(false)}>Cerrar</button>
                                        </div>
                                    </>
                                )}
                            </>
                        )}
                    </div>
                </div>
            )}

            {showConfirmModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50">
                    <div className="bg-white p-6 rounded-xl shadow-lg text-center">
                        {showConfirmModal === 'cancel' ? (
                            <>
                                <h2 className="text-xl font-semibold mb-4">¿Cancelar la reserva {booking?.confirmation_number}?</h2>
                                {invoice && (
                                    <p className="text-sm text-orange mb-4 max-w-md mx-auto">
                                        Tiene la factura {invoice.invoiceNumber} emitida, que sigue vigente aunque se cancele la reserva. Si no corresponde cobrarla, habrá que rectificarla.
                                    </p>
                                )}
                            </>
                        ) : invoice ? (
                            <h2 className="text-xl font-semibold mb-4 max-w-md">La reserva {booking?.confirmation_number} tiene la factura {invoice.invoiceNumber} emitida y no se puede eliminar. Puedes cancelarla.</h2>
                        ) : (
                            <h2 className="text-xl font-semibold mb-4">¿Eliminar la reserva {booking?.confirmation_number}? Esta acción no se puede deshacer.</h2>
                        )}
                        <div className="flex justify-center gap-4">
                            <Button className='bg-gray bg-opacity-50 text-gray-dark text-opacity-75' onClick={() => setShowConfirmModal(null)}>Volver</Button>
                            {!(showConfirmModal === 'delete' && invoice) && (
                                <Button className={`bg-opacity-50 text-gray-dark text-opacity-75 ${showConfirmModal === 'cancel' ? 'bg-yellow' : 'bg-orange'}`}
                                    onClick={() => { setShowConfirmModal(null); showConfirmModal === 'cancel' ? handleCancel() : handleDelete(); }}>
                                    {showConfirmModal === 'cancel' ? 'Cancelar reserva' : 'Eliminar reserva'}
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </>
    )
}
