import {
  ACCOUNT_NAME_MAX_LENGTH,
  INDIAN_MOBILE_ERROR,
  indianMobileDigits,
  normalizeCustomerMobile,
  normalizeCustomerName,
  normalizeLoginEmail
} from './account.mjs';
import { isTripDate } from './driver-trip.mjs';

export const HIRING_MAX_FIELDS = 30;
export const HIRING_MAX_DOCUMENT_FIELDS = 3;
export const HIRING_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const HIRING_MAX_COMBINED_BYTES = 10 * 1024 * 1024;
export const HIRING_MAX_REQUEST_BYTES = 11 * 1024 * 1024;
export const HIRING_PENDING_EXPIRY_DAYS = 180;
export const HIRING_DOCUMENT_RETENTION_DAYS = 90;
export const HIRING_PERSONAL_RETENTION_MONTHS = 12;
export const HIRING_WAITING_MESSAGE = 'Your application is waiting.';

export const HIRING_JOB_STATUSES = ['open', 'closed'];
export const HIRING_APPLICATION_STATES = ['pending', 'approved', 'rejected', 'expired'];
export const HIRING_CORE_CONTACT_KEYS = ['name', 'mobile', 'email'];
export const HIRING_CUSTOM_FIELD_TYPES = [
  'short_text',
  'long_text',
  'number',
  'date',
  'single_choice',
  'multiple_choice',
  'checkbox',
  'document'
];

const UNPRINTABLE = /[\p{Cc}\u2028\u2029]/u;
const FIELD_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function defaultHiringContactFields() {
  return [
    {
      id: 'name',
      systemKey: 'name',
      type: 'name',
      label: 'Full name',
      helpText: 'Enter your full legal name.',
      required: true
    },
    {
      id: 'mobile',
      systemKey: 'mobile',
      type: 'mobile',
      label: 'Mobile number',
      helpText: 'Enter a 10-digit Indian mobile number.',
      required: true
    },
    {
      id: 'email',
      systemKey: 'email',
      type: 'email',
      label: 'Email address',
      helpText: 'We will send your application update here.',
      required: true
    }
  ];
}

export function defaultDemoHiringFields() {
  return [
    {
      id: 'name',
      systemKey: 'name',
      type: 'name',
      label: 'Full name',
      helpText: 'Enter your name as it appears on your driving licence.',
      required: true
    },
    {
      id: 'mobile',
      systemKey: 'mobile',
      type: 'mobile',
      label: 'Mobile number',
      helpText: 'Enter your 10-digit Indian mobile number.',
      required: true
    },
    {
      id: 'email',
      systemKey: 'email',
      type: 'email',
      label: 'Email address',
      helpText: 'We will notify you by email when your application is approved.',
      required: true
    },
    {
      id: 'driving_experience',
      type: 'short_text',
      label: 'Driving experience',
      helpText: 'Describe your driving experience, years on the road, and vehicle types.',
      required: true
    },
    {
      id: 'driving_licence',
      type: 'document',
      label: 'Driving licence',
      helpText: 'Upload a PDF, JPEG, or PNG copy of your valid driving licence (up to 5 MiB).',
      required: true
    }
  ];
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (UNPRINTABLE.test(trimmed)) return '';
  return trimmed.length <= maxLength ? trimmed : '';
}

function defaultIdGenerator(seen) {
  let counter = 1;
  return () => {
    let candidate;
    do {
      candidate = `field_${Date.now().toString(36)}_${counter++}`;
    } while (seen.has(candidate));
    return candidate;
  };
}

export function validateHiringFieldsDefinition(rawFields, { assignId } = {}) {
  const errors = {};
  if (!Array.isArray(rawFields)) {
    errors.fields = 'Form fields must be a list.';
    return { errors, fields: [] };
  }
  if (rawFields.length > HIRING_MAX_FIELDS) {
    errors.fields = `Keep the form to ${HIRING_MAX_FIELDS} fields or fewer.`;
    return { errors, fields: [] };
  }

  const seenIds = new Set();
  const seenCore = new Set();
  const nextId = assignId || defaultIdGenerator(seenIds);
  const fields = [];
  let docCount = 0;

  for (let index = 0; index < rawFields.length; index += 1) {
    const entry = rawFields[index];
    if (!entry || typeof entry !== 'object') {
      errors[`fields.${index}`] = `Field ${index + 1} is invalid.`;
      continue;
    }

    const rawSystemKey = typeof entry.systemKey === 'string'
      ? entry.systemKey.trim()
      : (HIRING_CORE_CONTACT_KEYS.includes(entry.id) ? entry.id : '');

    const label = cleanText(entry.label, 120);
    if (!label) {
      errors[`fields.${index}.label`] = `Field ${index + 1} needs a label of 1 to 120 characters.`;
      continue;
    }

    const rawHelp = entry.helpText == null ? '' : String(entry.helpText).trim();
    if (rawHelp.length > 300 || (rawHelp && UNPRINTABLE.test(rawHelp))) {
      errors[`fields.${index}.helpText`] = `Field ${index + 1} help text must be 300 characters or fewer.`;
      continue;
    }

    if (HIRING_CORE_CONTACT_KEYS.includes(rawSystemKey)) {
      if (seenCore.has(rawSystemKey)) {
        errors.fields = `Duplicate required contact field: ${rawSystemKey}.`;
        continue;
      }
      seenCore.add(rawSystemKey);
      seenIds.add(rawSystemKey);
      fields.push({
        id: rawSystemKey,
        systemKey: rawSystemKey,
        type: rawSystemKey,
        label,
        helpText: rawHelp,
        required: true
      });
      continue;
    }

    const type = typeof entry.type === 'string' ? entry.type.trim() : '';
    if (!HIRING_CUSTOM_FIELD_TYPES.includes(type)) {
      errors[`fields.${index}.type`] = `Field ${index + 1} has an unsupported field type.`;
      continue;
    }

    if (type === 'document') {
      docCount += 1;
      if (docCount > HIRING_MAX_DOCUMENT_FIELDS) {
        errors.fields = `A form can contain at most ${HIRING_MAX_DOCUMENT_FIELDS} document fields.`;
        continue;
      }
    }

    let id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) {
      id = nextId();
    } else if (!FIELD_ID_RE.test(id) || HIRING_CORE_CONTACT_KEYS.includes(id)) {
      errors[`fields.${index}.id`] = `Field ${index + 1} has an invalid field identifier.`;
      continue;
    }
    if (seenIds.has(id)) {
      errors[`fields.${index}.id`] = `Duplicate field identifier: ${id}.`;
      continue;
    }
    seenIds.add(id);

    const field = {
      id,
      type,
      label,
      helpText: rawHelp,
      required: Boolean(entry.required)
    };

    if (type === 'single_choice' || type === 'multiple_choice') {
      const rawChoices = Array.isArray(entry.choices) ? entry.choices : [];
      const choices = [];
      const seenChoices = new Set();
      for (const rawChoice of rawChoices) {
        const choice = cleanText(String(rawChoice ?? ''), 120);
        if (!choice) continue;
        const folded = choice.toLowerCase();
        if (seenChoices.has(folded)) continue;
        seenChoices.add(folded);
        choices.push(choice);
        if (choices.length >= 30) break;
      }
      if (choices.length === 0) {
        errors[`fields.${index}.choices`] = `${label} needs at least one choice.`;
        continue;
      }
      field.choices = choices;
    }

    fields.push(field);
  }

  for (const key of HIRING_CORE_CONTACT_KEYS) {
    if (!seenCore.has(key)) {
      errors.fields = `The form must include the required ${key} contact field.`;
      break;
    }
  }

  return { errors, fields };
}

export function validateHiringSubmissionValues(fields, contactInput, rawAnswers, filesByFieldId = {}) {
  const details = {};
  const answers = {};
  const source = rawAnswers && typeof rawAnswers === 'object' && !Array.isArray(rawAnswers) ? rawAnswers : {};
  const contactSource = contactInput && typeof contactInput === 'object' ? contactInput : {};

  const name = normalizeCustomerName(contactSource.name);
  if (!name) details.name = `Enter your full name of 1 to ${ACCOUNT_NAME_MAX_LENGTH} characters.`;

  const mobileDisplay = normalizeCustomerMobile(contactSource.mobile);
  const mobileDigits = indianMobileDigits(contactSource.mobile);
  if (!mobileDisplay || !mobileDigits) details.mobile = INDIAN_MOBILE_ERROR;

  const email = normalizeLoginEmail(contactSource.email);
  if (!email) details.email = 'Enter a valid email address.';

  let combinedBytes = 0;
  let sizeExceeded = false;

  for (const field of fields) {
    if (field.systemKey) continue;

    if (field.type === 'document') {
      const file = filesByFieldId[field.id];
      if (!file) {
        if (field.required) details[field.id] = `${field.label} is required.`;
        continue;
      }
      const byteLength = Number(file.size ?? file.byteCount ?? file.buffer?.length ?? 0);
      if (byteLength <= 0) {
        details[field.id] = `${field.label} cannot be empty.`;
        continue;
      }
      if (byteLength > HIRING_MAX_FILE_BYTES) {
        details[field.id] = `${field.label} must be 5 MiB or smaller.`;
        sizeExceeded = true;
        continue;
      }
      combinedBytes += byteLength;
      if (combinedBytes > HIRING_MAX_COMBINED_BYTES) {
        details[field.id] = 'Uploaded documents exceed the 10 MiB combined limit.';
        sizeExceeded = true;
      }
      continue;
    }

    const raw = source[field.id];

    if (field.type === 'checkbox') {
      const checked = raw === true || raw === 'true';
      if (raw !== undefined && raw !== null && typeof raw !== 'boolean' && raw !== 'true' && raw !== 'false') {
        details[field.id] = `Choose yes or no for ${field.label}.`;
        continue;
      }
      if (field.required && !checked) {
        details[field.id] = `${field.label} is required.`;
        continue;
      }
      if (raw !== undefined && raw !== null) answers[field.id] = checked;
      continue;
    }

    if (field.type === 'multiple_choice') {
      const list = Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : null;
      if (list === null) {
        details[field.id] = `Choose valid options for ${field.label}.`;
        continue;
      }
      const cleaned = [];
      const seen = new Set();
      let invalidChoice = false;
      for (const item of list) {
        const text = typeof item === 'string' ? item.trim() : '';
        if (!field.choices?.includes(text)) {
          invalidChoice = true;
          break;
        }
        if (!seen.has(text)) {
          seen.add(text);
          cleaned.push(text);
        }
      }
      if (invalidChoice) {
        details[field.id] = `Choose valid options for ${field.label}.`;
        continue;
      }
      if (field.required && cleaned.length === 0) {
        details[field.id] = `${field.label} is required.`;
        continue;
      }
      if (cleaned.length > 0) answers[field.id] = cleaned;
      continue;
    }

    const text = raw == null ? '' : String(raw).trim();
    if (!text) {
      if (field.required) details[field.id] = `${field.label} is required.`;
      continue;
    }

    if (UNPRINTABLE.test(text) && field.type !== 'long_text') {
      details[field.id] = `${field.label} contains unsupported characters.`;
      continue;
    }

    switch (field.type) {
      case 'short_text':
        if (text.length > 255) details[field.id] = `Keep ${field.label} under 255 characters.`;
        else answers[field.id] = text;
        break;
      case 'long_text':
        if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u.test(text)) {
          details[field.id] = `${field.label} contains unsupported control characters.`;
        } else if (text.length > 2000) {
          details[field.id] = `Keep ${field.label} under 2000 characters.`;
        } else {
          answers[field.id] = text;
        }
        break;
      case 'number': {
        const num = Number(text);
        if (!Number.isFinite(num)) details[field.id] = `Enter a valid number for ${field.label}.`;
        else answers[field.id] = num;
        break;
      }
      case 'date':
        if (!isTripDate(text)) details[field.id] = `Enter a valid date (YYYY-MM-DD) for ${field.label}.`;
        else answers[field.id] = text;
        break;
      case 'single_choice':
        if (!field.choices?.includes(text)) details[field.id] = `Choose one of the options for ${field.label}.`;
        else answers[field.id] = text;
        break;
      default:
        break;
    }
  }

  return {
    details,
    sizeExceeded,
    contact: { name, mobileDisplay, mobileDigits, email },
    answers
  };
}

export function reconcileHiringDraft(prevAnswers, prevFiles, newFields) {
  const answers = {};
  const files = {};
  const attention = [];
  const sourceAnswers = prevAnswers && typeof prevAnswers === 'object' ? prevAnswers : {};
  const sourceFiles = prevFiles && typeof prevFiles === 'object' ? prevFiles : {};

  for (const field of newFields) {
    if (field.systemKey) continue;
    if (field.type === 'document') {
      if (sourceFiles[field.id]) files[field.id] = sourceFiles[field.id];
      else if (field.required) attention.push(field.id);
      continue;
    }
    const existing = sourceAnswers[field.id];
    if (existing === undefined || existing === null || existing === '') {
      if (field.required) attention.push(field.id);
      continue;
    }
    if (field.type === 'multiple_choice') {
      if (Array.isArray(existing)) {
        const valid = existing.filter((item) => field.choices?.includes(item));
        if (valid.length > 0) answers[field.id] = valid;
        if (valid.length !== existing.length || (field.required && valid.length === 0)) {
          attention.push(field.id);
        }
      } else {
        attention.push(field.id);
      }
      continue;
    }
    if (field.type === 'single_choice') {
      if (typeof existing === 'string' && field.choices?.includes(existing)) {
        answers[field.id] = existing;
      } else {
        attention.push(field.id);
      }
      continue;
    }
    if (field.type === 'checkbox') {
      if (typeof existing === 'boolean') {
        answers[field.id] = existing;
        if (field.required && !existing) attention.push(field.id);
      } else {
        attention.push(field.id);
      }
      continue;
    }
    if (field.type === 'number') {
      if (typeof existing === 'number' || (typeof existing === 'string' && existing.trim() !== '' && Number.isFinite(Number(existing)))) {
        answers[field.id] = existing;
      } else {
        attention.push(field.id);
      }
      continue;
    }
    if (field.type === 'date') {
      if (typeof existing === 'string' && isTripDate(existing.trim())) {
        answers[field.id] = existing.trim();
      } else {
        attention.push(field.id);
      }
      continue;
    }
    if (typeof existing === 'string') {
      const limit = field.type === 'long_text' ? 2000 : 255;
      if (existing.trim().length <= limit) answers[field.id] = existing;
      else attention.push(field.id);
    } else {
      attention.push(field.id);
    }
  }

  return { answers, files, attention };
}
