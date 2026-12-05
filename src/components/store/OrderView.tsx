import { absUrl, azn, fmtDate, OrderDetail, OrderRow, STATUS_LABEL, STATUS_TONE } from '../../lib/store';

export function StatusBadge({ s }: { s: OrderRow['status'] }) {
  return (
    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${STATUS_TONE[s]}`}>{STATUS_LABEL[s]}</span>
  );
}

/** Sifarişin tərkibi + ödəniş + imza (admin və şirkət paneli ortaq istifadə edir) */
export function OrderView({ o }: { o: OrderDetail }) {
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge s={o.status} />
        <span className="text-xs text-muted">{fmtDate(o.created_at)}</span>
        <span className="text-xs font-bold text-ink-soft">
          {o.payment_method === 'card' ? 'Kartla' : 'Qapıda nağd'} ·{' '}
          {o.payment_status === 'paid' ? 'ödənilib' : o.payment_status === 'refunded' ? 'geri qaytarılıb' : 'ödənilməyib'}
        </span>
      </div>
      <div className="rounded-xl bg-surface-alt p-3">
        <p className="font-bold text-ink">{o.contact_name || 'Müştəri'} · {o.contact_phone}</p>
        <p className="text-ink-soft">{o.address}</p>
        {o.latitude != null && o.longitude != null && (
          <a
            className="text-brand-600 font-bold text-xs"
            href={`https://www.google.com/maps?q=${o.latitude},${o.longitude}`}
            target="_blank"
            rel="noreferrer"
          >
            Xəritədə aç
          </a>
        )}
        {o.note && <p className="text-xs text-muted mt-1">Qeyd: {o.note}</p>}
      </div>
      <div className="divide-y divide-border rounded-xl border border-border">
        {o.items.map((it, i) => (
          <div key={i} className="flex items-center gap-2 px-3 py-2">
            {it.image ? <img src={it.image} alt="" className="w-9 h-9 rounded-lg object-cover" /> : <div className="w-9 h-9 rounded-lg bg-surface-alt" />}
            <span className="flex-1 text-ink">{it.title}</span>
            <span className="text-muted">
              {it.quantity} × {azn(it.unit_price)}
            </span>
            <span className="font-bold text-ink w-20 text-right">{azn(it.line_total)}</span>
          </div>
        ))}
      </div>
      <div className="space-y-1">
        <Row l="Məhsullar" r={azn(o.items_total)} />
        {Number(o.discount_total) > 0 && <Row l="Endirim" r={`−${azn(o.discount_total)}`} />}
        <Row l="Çatdırılma" r={azn(o.delivery_fee)} />
        <Row l="Cəmi" r={azn(o.total)} bold />
        {o.commission_amount != null && <Row l={`Ellit komissiyası (${Number(o.commission_pct)}%)`} r={azn(o.commission_amount)} />}
      </div>
      {o.cancel_reason && <p className="text-danger text-xs font-bold">Ləğv səbəbi: {o.cancel_reason}</p>}
      {o.signature_url && (
        <div>
          <p className="text-xs font-bold text-muted mb-1">Müştərinin imzası</p>
          <img src={absUrl(o.signature_url)} alt="İmza" className="rounded-xl border border-border bg-white max-h-32" />
        </div>
      )}
      <div className="text-xs text-muted space-y-0.5">
        {o.events.map((e, i) => (
          <p key={i}>
            {fmtDate(e.created_at)} — {STATUS_LABEL[e.status] || e.status}
            {e.note ? ` (${e.note})` : ''}
          </p>
        ))}
      </div>
    </div>
  );
}

function Row({ l, r, bold }: { l: string; r: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? 'font-extrabold text-ink' : 'text-ink-soft'}`}>
      <span>{l}</span>
      <span>{r}</span>
    </div>
  );
}
