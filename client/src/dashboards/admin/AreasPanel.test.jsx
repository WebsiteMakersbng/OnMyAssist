import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../api.js';
import { setLocale } from '../../i18n.js';
import AreasPanel from './AreasPanel.jsx';

vi.mock('../../api.js', () => ({ api: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  setLocale('en');
});

it('pages the directory and searches by PIN code and related locality', async () => {
  const filler = Array.from({ length: 20 }, (_, index) => ({ id: index + 2, name: `Area ${index + 1}` }));
  api.mockResolvedValue({ areas: [...filler, { id: 1, name: 'Somajiguda', postalCodes: ['500082'] }] });
  render(<AreasPanel token="admin-token" />);

  await screen.findByText('1–20 / 21');
  expect(screen.queryByText('Somajiguda')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Somajiguda')).toBeTruthy();

  const search = screen.getByRole('searchbox', { name: 'Search coverage areas' });
  fireEvent.change(search, { target: { value: 'Panjagutta' } });
  expect(screen.getByText('Somajiguda')).toBeTruthy();
  expect(screen.queryByText('Area 1')).toBeNull();
  fireEvent.change(search, { target: { value: '500082' } });
  expect(screen.getByText('Somajiguda')).toBeTruthy();
  fireEvent.change(search, { target: { value: 'zzzzzz' } });
  expect(screen.getByText('No matching areas')).toBeTruthy();
});

it('edits an area with its loaded revision and keeps the in-use deletion guard', async () => {
  const area = { id: 1, name: 'Somajiguda', postalCodes: ['500082'], employees: 1, revision: 3 };
  api.mockResolvedValueOnce({ areas: [area] })
    .mockResolvedValueOnce({ area: { ...area, postalCodes: ['500082', '500083'], revision: 4 } });
  render(<AreasPanel token="admin-token" />);

  const edit = await screen.findByRole('button', { name: 'Edit Somajiguda' });
  expect(screen.getByRole('button', { name: 'Delete Somajiguda' }).disabled).toBe(true);
  fireEvent.click(edit);
  fireEvent.change(screen.getByLabelText('PIN codes'), { target: { value: '500082, 500083' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save area' }));

  await waitFor(() => expect(screen.getByText('500083')).toBeTruthy());
  expect(api).toHaveBeenLastCalledWith('/admin/areas/1', {
    method: 'PATCH', token: 'admin-token',
    body: JSON.stringify({ name: 'Somajiguda', postalCodes: ['500082', '500083'], expectedRevision: 3 })
  });
});
