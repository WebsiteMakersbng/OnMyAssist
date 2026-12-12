import { t, useLocale } from '../../i18n.js';
import { Check } from '../Icons.jsx';

// Progress through the booking. Any page already reached can be opened directly.
export default function StepBar({ steps, current, reached, onSelect }) {
  useLocale();
  return (
    <nav aria-label={t('booking.progressLabel')}>
      <ol className="stepbar">
        {steps.map((step, index) => {
          const done = index < reached && index !== current;
          return (
            <li key={step.id} className="stepbar__item" data-done={index < current}>
              <button
                type="button"
                className="stepbar__button"
                aria-current={index === current ? 'step' : undefined}
                data-done={done}
                disabled={index > reached}
                onClick={() => onSelect(index)}
              >
                <span className="stepbar__dot">{done ? <Check size={14} /> : index + 1}</span>
                <span className="stepbar__title">{step.title}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
