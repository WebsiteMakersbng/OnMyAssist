import { formatDuration, formatRate } from '../../api.js';

function show(field, value) {
  if (field.type === 'location') {
    return value?.lat && value?.lng ? `${value.lat}, ${value.lng}` : '';
  }
  if (field.type === 'date' && value) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  return String(value ?? '').trim();
}

function Group({ title, rows, onEdit }) {
  return (
    <section className="review__group">
      <div className="review__head">
        <h3>{title}</h3>
        <button type="button" className="text-link" onClick={onEdit} aria-label={`Edit ${title.toLowerCase()}`}>
          Edit
        </button>
      </div>
      <dl>
        {rows.map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value || <span className="muted">Not given</span>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// Everything entered so far, with a way back to each page.
export default function Review({ service, steps, areaName, answers, onEdit }) {
  return (
    <div className="review">
      {steps.map((step, index) => {
        if (step.id === 'review') return null;
        const rows =
          step.id === 'service'
            ? [
                { label: 'Service', value: service.name },
                { label: 'Booking length', value: formatDuration(service.durationMinutes) }
              ]
            : [
                ...(step.asksArea ? [{ label: 'Area', value: areaName }] : []),
                ...step.fields.map((field) => ({
                  label: field.label,
                  value: show(field, answers[field.key])
                }))
              ];
        return <Group key={step.id} title={step.title} rows={rows} onEdit={() => onEdit(index)} />;
      })}
      <p className="review__price">
        <strong>{formatRate(service.rateAmount)}</strong> per {service.rateUnit} · {service.paymentTiming}
      </p>
    </div>
  );
}
