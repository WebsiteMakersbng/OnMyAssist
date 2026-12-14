import { t, useLocale } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { VEHICLE_LABELS } from '../../driverBooking.js';
import { VEHICLE_GROUPS } from './vehicleDraft.js';
import VehicleThumbnail from './VehicleThumbnail.jsx';
import { Car, Check, Chevron, Sliders } from '../Icons.jsx';

const GROUP_ICONS = { carType: Car, transmission: Sliders };

// Icons for the built-in launch choices, shown when no admin crop is saved.
const DEFAULT_ICONS = {
  hatchback: '/images/vehicle-icons/hatchback.svg',
  sedan: '/images/vehicle-icons/sedan.svg',
  suv: '/images/vehicle-icons/suv.svg',
  manual: '/images/vehicle-icons/manual.svg',
  automatic: '/images/vehicle-icons/automatic.svg'
};

function VehicleSelect({ id, label, choices, selected, invalid, describedBy, onPick }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const selectedIndex = choices.findIndex(({ id: choiceId }) => choiceId === selected?.id);
  const [active, setActive] = useState(() => (selectedIndex >= 0 ? selectedIndex : 0));
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const optionRefs = useRef([]);
  const listId = `${id}-list`;

  useEffect(() => {
    if (!open) setActive(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return undefined;
    optionRefs.current[active]?.focus();
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
    // Focus only on open; active tracks focus afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function close(returnFocus = false) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function pick(choice) {
    onPick(choice);
    close(true);
  }

  function focusOption(index) {
    setActive(index);
    optionRefs.current[index]?.focus();
  }

  function onTriggerKeyDown(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (open) return;
    setActive(event.key === 'ArrowDown'
      ? (selectedIndex >= 0 ? selectedIndex : 0)
      : (selectedIndex >= 0 ? selectedIndex : choices.length - 1));
    setOpen(true);
  }

  function onListKeyDown(event) {
    if (event.key === 'ArrowDown') { event.preventDefault(); focusOption((active + 1) % choices.length); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusOption((active - 1 + choices.length) % choices.length); }
    else if (event.key === 'Home') { event.preventDefault(); focusOption(0); }
    else if (event.key === 'End') { event.preventDefault(); focusOption(choices.length - 1); }
    else if (event.key === 'Escape') { event.preventDefault(); close(true); }
    else if (event.key === 'Tab') setOpen(false);
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const query = event.key.toLowerCase();
      const offset = choices.findIndex((choice, index) =>
        index > active && choice.label.toLowerCase().startsWith(query));
      const wrapped = offset >= 0 ? offset
        : choices.findIndex((choice) => choice.label.toLowerCase().startsWith(query));
      if (wrapped >= 0) { event.preventDefault(); focusOption(wrapped); }
    }
  }

  return (
    <div className="vehicle-select" ref={rootRef}>
      <button
        type="button"
        id={id}
        ref={triggerRef}
        className="vehicle-select__trigger"
        data-open={open || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-required="true"
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={onTriggerKeyDown}
      >
        {selected && <VehicleThumbnail src={selected.imageUrl} fallback={DEFAULT_ICONS[selected.id]} />}
        <span className={selected ? undefined : 'vehicle-select__placeholder'}>
          {selected?.label ?? t('common.selectOption')}
        </span>
        <span className="vehicle-select__chevron" aria-hidden="true"><Chevron size={18} /></span>
      </button>
      {open && (
        <div
          role="listbox"
          id={listId}
          aria-label={label}
          className="vehicle-select__list"
          onKeyDown={onListKeyDown}
        >
          {choices.map((choice, index) => (
            <button
              key={choice.id}
              type="button"
              role="option"
              aria-selected={choice.id === selected?.id}
              className="vehicle-select__option"
              data-active={index === active || undefined}
              tabIndex={index === active ? 0 : -1}
              ref={(node) => { optionRefs.current[index] = node; }}
              onFocus={() => setActive(index)}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(choice)}
            >
              <VehicleThumbnail src={choice.imageUrl} fallback={DEFAULT_ICONS[choice.id]} />
              <span>{choice.label}</span>
              {choice.id === selected?.id && <span className="vehicle-select__check" aria-hidden="true"><Check size={16} /></span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function VehicleFields({ options, vehicle, errors, onSelect, onConfirm }) {
  useLocale();
  return (
    <div className="fields vehicle-fields">
      {Object.entries(VEHICLE_GROUPS).map(([key, group]) => {
        const pending = vehicle.pending[key];
        const error = errors[`vehicle.${key}Id`];
        const message = pending === 'renamed' ? t('vehicle.nameChanged')
          : pending === 'unavailable' ? t('vehicle.previousUnavailable') : error;
        const id = `vehicle-${key}`;
        const selected = options[group].find(({ id: choiceId }) => choiceId === vehicle.selections[key]?.id);
        const GroupIcon = GROUP_ICONS[key];
        return (
          <div key={key} className="field field--half vehicle-field" data-invalid={Boolean(pending || error)}>
            <label htmlFor={id}>{GroupIcon && <span className="field__label-icon"><GroupIcon size={15} /></span>}{VEHICLE_LABELS[key]}</label>
            <VehicleSelect
              id={id}
              label={VEHICLE_LABELS[key]}
              choices={options[group]}
              selected={selected}
              invalid={Boolean(pending || error)}
              describedBy={message ? `${id}-message` : undefined}
              onPick={(choice) => onSelect(key, choice)}
            />
            {message && <p className="field__error" id={`${id}-message`} role="status">{message}</p>}
            {pending === 'renamed' && <button type="button" className="btn btn--ghost btn--small" onClick={() => onConfirm(key)}>
              Confirm {vehicle.selections[key]?.label}
            </button>}
          </div>
        );
      })}
    </div>
  );
}
