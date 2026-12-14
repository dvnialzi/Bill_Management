import { projectUrl, publishableKey } from './config.js';

const $ = (selector) => document.querySelector(selector);
const currency = new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR' });
const dateFormat = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-MY', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dayInMilliseconds = 86400000;
const upcomingDays = 5;
const month = $('#month');
month.value = today().slice(0, 7);
const storageKey = 'billbook-demo-v1';
const peopleStorageKey = 'billbook-demo-people-v1';
const configKey = 'billbook-config-v1';
const configuredProject = projectUrl && publishableKey ? { url: projectUrl, key: publishableKey } : null;
const notices = $('#message');
const editor = $('#editor');
const billForm = $('#billForm');
const deleteDialog = $('#deleteDialog');
const deleteForm = $('#deleteForm');
const confirmDelete = $('#confirmDelete');
const cancelDelete = $('#cancelDelete');
const personDialog = $('#personDialog');
const personForm = $('#personForm');
const qrDialog = $('#qrDialog');
const qrFile = $('#qrFile');
const uploadQr = $('#uploadQr');
const qrTypes = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);
const qrBucket = 'billbook-payment-qr';
let editing;
let filter = 'all';
let personFilter = 'all';
let rows = [];
const selectedBillIds = new Set();
let upcoming = [];
let upcomingStart;
let upcomingEnd;
let upcomingError;
let people = [];
let db;
let user;
let connected = false;
let refreshId = 0;
let noticeTimer;
let qrAccount = {};
let qrUrl;

function readLocal(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function dayOf(billingMonth, day) {
  const [year, number] = billingMonth.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return billingMonth + '-' + String(Math.min(day, lastDay)).padStart(2, '0');
}

function demo() {
  const saved = readLocal(storageKey);
  if (Array.isArray(saved)) return saved;
  const current = today().slice(0, 7);
  return [
    ['Home internet', 129, 12, null, false],
    ['Electricity', 86.4, 18, null, false],
    ['Phone installment', 210, 24, 5, false],
    ['Water bill', 24.8, 3, null, true],
  ].map(([name, amount, day, months_remaining, paid]) => ({
    id: crypto.randomUUID(), series_id: crypto.randomUUID(), billing_month: current + '-01',
    name, amount, due_date: dayOf(current, day), months_remaining, reminder_days: 3,
    payment_url: null, paid_at: paid ? new Date().toISOString() : null,
  }));
}

let demoRows = configuredProject ? [] : demo();
let demoPeople = readLocal(peopleStorageKey) ?? [];
function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}
function button(label, handler, className) {
  const control = element('button', className, label);
  control.type = 'button';
  control.addEventListener('click', () => work(control, handler));
  return control;
}
function notice(message) {
  clearTimeout(noticeTimer);
  notices.textContent = message;
  notices.hidden = false;
  noticeTimer = setTimeout(() => { notices.hidden = true; }, 5000);
}
async function work(control, task, errorNode) {
  control.disabled = true;
  if (errorNode) errorNode.textContent = '';
  try { await task(); }
  catch (error) {
    if (errorNode) errorNode.textContent = error.message || 'Something went wrong.';
    else notice(error.message || 'Something went wrong.');
  } finally { control.disabled = false; }
}
function updateAccount() {
  const cloudMode = connected || Boolean(configuredProject);
  $('#mode').textContent = user ? 'Cloud workspace' : cloudMode ? 'Supabase workspace' : 'Demo workspace';
  $('#account').textContent = user ? 'Account' : cloudMode ? 'Sign in' : 'Connect Supabase';
  $('#new').disabled = cloudMode && !user;
  $('#newPerson').disabled = cloudMode && !user;
  $('#email').textContent = user?.email ?? '';
  syncPaymentQr();
}
function setQrImage(image) {
  if (qrUrl) URL.revokeObjectURL(qrUrl);
  qrUrl = image ? URL.createObjectURL(image) : null;
  const preview = $('#paymentQr');
  const download = $('#downloadQr');
  if (qrUrl) {
    preview.src = qrUrl;
    download.href = qrUrl;
    download.download = 'payment-qr.' + (qrTypes.get(image.type) ?? 'png');
  } else {
    preview.removeAttribute('src');
    download.removeAttribute('href');
  }
  $('#showQr').hidden = !qrUrl;
  uploadQr.textContent = qrUrl ? 'Replace QR image' : 'Add QR image';
}
function qrStorageMessage(error, fallback) {
  if (/bucket not found|resource was not found/i.test(error.message)) {
    return 'Run supabase/upgrade-payment-qr.sql in your Supabase SQL Editor to enable QR images.';
  }
  return fallback;
}
async function syncPaymentQr() {
  const owner = user?.id;
  if (qrAccount.owner === owner && qrAccount.client === db) return;
  const account = qrAccount = { owner, client: db };
  const status = $('#qrStatus');
  qrDialog.close();
  setQrImage(null);
  uploadQr.hidden = !owner;
  uploadQr.disabled = Boolean(owner);
  status.textContent = owner ? 'Loading your QR image…' : 'Sign in to add your QR image.';
  if (!owner) return;
  try {
    const { data, error } = await db.storage.from(qrBucket).download(owner + '/payment-qr');
    if (qrAccount !== account) return;
    if (data) setQrImage(data);
    status.textContent = data ? 'Ready to show or save.' : !error || /object not found/i.test(error.message)
      ? 'Add a PNG, JPG, or WebP image up to 5 MB.'
      : qrStorageMessage(error, 'Could not load your QR image. Refresh to try again.');
  } catch {
    if (qrAccount === account) status.textContent = 'Could not load your QR image. Refresh to try again.';
  } finally {
    if (qrAccount === account) uploadQr.disabled = false;
  }
}
function billingLabel(value) {
  return monthFormat.format(new Date(value + '-01'));
}
function matchesPerson(bill) {
  const assignments = bill.person_ids ?? [];
  return personFilter === 'all' || (personFilter === 'unassigned' ? assignments.length === 0 : assignments.includes(personFilter));
}
function daysUntil(date, from = today()) {
  return (Date.parse(date) - Date.parse(from)) / dayInMilliseconds;
}
function renderUpcoming() {
  const list = $('#upcomingList');
  const count = $('#upcomingCount');
  const visible = upcoming.filter(matchesPerson);
  $('#upcomingRange').textContent = dateFormat.formatRange(new Date(upcomingStart), new Date(upcomingEnd)) + ' · All billing months';
  count.hidden = !visible.length;
  count.textContent = visible.length + (visible.length === 1 ? ' bill' : ' bills');
  if (!visible.length) {
    const signInRequired = (connected || configuredProject) && !user;
    const status = signInRequired ? 'Sign in to see upcoming bills.' : upcomingError ? 'Could not load upcoming bills. Refresh to try again.' : 'No unpaid bills due in this period.';
    list.replaceChildren(element('p', 'empty', status));
    return;
  }
  const items = visible.map((bill) => {
    const row = element('article', 'upcoming-bill');
    const info = element('div');
    const days = daysUntil(bill.due_date, upcomingStart);
    const due = days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days} days`;
    info.append(element('strong', '', bill.name), element('span', 'detail', due + ' · ' + dateFormat.format(new Date(bill.due_date))));
    row.append(info, element('strong', '', currency.format(bill.amount)), button('Mark paid', () => togglePaid(bill), 'secondary'));
    return row;
  });
  list.replaceChildren(...items);
}
function billTotal(bills) {
  const cents = bills.reduce((sum, bill) => sum + Math.round(Number(bill.amount) * 100), 0);
  return currency.format(cents / 100);
}
function updateSelectionTotal() {
  const selected = rows.filter((bill) => selectedBillIds.has(bill.id));
  $('#selectedTotal').textContent = billTotal(selected);
  $('#selectedCount').textContent = selected.length + ' selected';
  $('#clearSelection').hidden = selected.length === 0;
}
function render() {
  renderUpcoming();
  const folderRows = rows.filter(matchesPerson);
  const paid = folderRows.filter((bill) => bill.paid_at);
  const unpaid = folderRows.filter((bill) => !bill.paid_at);
  $('#unpaidTotal').textContent = billTotal(unpaid);
  $('#paidTotal').textContent = billTotal(paid);
  $('#totalAmount').textContent = billTotal(folderRows) + ' this month';
  $('#unpaidCount').textContent = unpaid.length + (unpaid.length === 1 ? ' unpaid bill' : ' unpaid bills');
  $('#paidCount').textContent = paid.length + (paid.length === 1 ? ' payment recorded' : ' payments recorded');
  $('#billCount').textContent = folderRows.length;
  $('#monthLabel').textContent = billingLabel(month.value);
  const visible = filter === 'paid' ? paid : filter === 'unpaid' ? unpaid : folderRows;
  const visibleIds = new Set(visible.map((bill) => bill.id));
  for (const id of selectedBillIds) {
    if (!visibleIds.has(id)) selectedBillIds.delete(id);
  }
  $('#billSelection').hidden = visible.length === 0;
  updateSelectionTotal();
  $('#resultCount').textContent = visible.length + (visible.length === 1 ? ' bill' : ' bills');
  const list = $('#list');
  list.replaceChildren();
  if (!visible.length) {
    const signInRequired = (connected || configuredProject) && !user;
    const empty = element('div', 'empty', signInRequired ? 'Sign in to see your saved bills.' : folderRows.length ? 'No bills match this filter.' : personFilter === 'all' ? 'No bills recorded for this month.' : 'No bills in this folder for this month.');
    if (!folderRows.length && !signInRequired) {
      empty.append(document.createElement('br'), button('Add bill', () => edit(), 'secondary'));
    }
    list.append(empty);
    return;
  }
  list.append(...visible.map(billRow));
}
function updateFolderButtons() {
  $('#peopleTabs').querySelectorAll('button').forEach((control) => {
    const active = control.dataset.person === personFilter;
    control.classList.toggle('active', active);
    control.setAttribute('aria-pressed', String(active));
  });
}
function renderFolders() {
  const folders = [{ id: 'all', name: 'All people' }, ...people, { id: 'unassigned', name: 'Unassigned' }];
  if (!folders.some((folder) => folder.id === personFilter)) personFilter = 'all';
  $('#peopleTabs').replaceChildren(...folders.map((folder) => {
    const control = button(folder.name, () => {
      personFilter = folder.id;
      updateFolderButtons();
      render();
    }, 'folder-button');
    control.dataset.person = folder.id;
    return control;
  }));
  updateFolderButtons();
}
function renderPersonChoices(selected) {
  const choices = people.map((person) => {
    const label = element('label', 'person-option');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'person_ids';
    input.value = person.id;
    input.checked = selected.includes(person.id);
    label.append(input, element('span', '', person.name));
    return label;
  });
  $('#billPeople').replaceChildren(...choices, button('+ Add person', openPersonDialog, 'secondary'));
}
function openPersonDialog() {
  personForm.reset();
  personForm.querySelector('.error').textContent = '';
  personDialog.showModal();
}
function missingPeopleTable(error) {
  return error?.code === 'PGRST205' || error?.code === '42P01';
}
async function createPerson(name) {
  if (!connected) {
    if (demoPeople.some((person) => person.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('A folder with this name already exists.');
    }
    const person = { id: crypto.randomUUID(), name };
    const next = [...demoPeople, person];
    localStorage.setItem(peopleStorageKey, JSON.stringify(next));
    demoPeople = next;
    return person;
  }
  if (!user) throw new Error('Sign in before creating a folder.');
  const { data, error } = await db.from('bill_people').insert({ name, user_id: user.id }).select('id,name').single();
  if (missingPeopleTable(error)) throw new Error('Apply supabase/upgrade-people-folders.sql to your Supabase project before creating a folder.');
  if (error?.code === '23505') throw new Error('A folder with this name already exists.');
  if (error) throw error;
  return data;
}
function safeLink(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { return null; }
  return null;
}
async function togglePaid(bill) {
  let nextMonth;
  if (bill.paid_at) {
    await save({ paid_at: null }, bill.id);
  } else {
    nextMonth = await markPaid(bill);
  }
  await refresh();
  if (nextMonth) {
    notice('Payment recorded. Next installment is in ' + billingLabel(nextMonth.slice(0, 7)) + '.');
  } else {
    notice(bill.paid_at ? 'Bill marked unpaid.' : 'Payment recorded.');
  }
}
function billRow(bill) {
  const row = element('article', 'bill');
  const title = element('div', 'bill-name');
  const selection = element('label', 'bill-select');
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selectedBillIds.has(bill.id);
  checkbox.setAttribute('aria-label', 'Select ' + bill.name + ', ' + currency.format(bill.amount));
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selectedBillIds.add(bill.id);
    else selectedBillIds.delete(bill.id);
    updateSelectionTotal();
  });
  selection.append(checkbox);
  const icon = element('span', 'badge-icon', [...bill.name][0]?.toUpperCase());
  icon.setAttribute('aria-hidden', 'true');
  const name = element('div');
  const remaining = bill.months_remaining == null ? 'Ongoing' : bill.months_remaining === 1 ? 'Final month' : bill.months_remaining + ' months remaining';
  name.append(element('strong', '', bill.name), element('span', 'detail', remaining));
  const assignedNames = people.filter((person) => bill.person_ids?.includes(person.id)).map((person) => person.name);
  if (assignedNames.length) name.append(element('span', 'detail assigned-people', assignedNames.join(', ')));
  title.append(selection, icon, name);
  const price = element('div', 'bill-amount');
  price.append(element('strong', '', currency.format(bill.amount)), element('span', 'detail', 'Due ' + dateFormat.format(new Date(bill.due_date))));
  const days = daysUntil(bill.due_date);
  const [status, style] = bill.paid_at ? ['Paid', 'paid'] : days < 0 ? ['Overdue', 'overdue'] : days === 0 ? ['Due today', 'soon'] : days <= 7 ? ['Due soon', 'soon'] : ['Upcoming', ''];
  const statusBox = element('div', 'bill-status');
  statusBox.append(element('span', 'status ' + style, status));
  const actions = element('div', 'bill-actions');
  const payment = safeLink(bill.payment_url);
  if (payment) {
    const link = element('a', '', 'Open biller');
    link.href = payment;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
  }
  actions.append(button('Edit', () => edit(bill)));
  actions.append(button(bill.paid_at ? 'Undo paid' : 'Mark paid', () => togglePaid(bill)));
  if (bill.months_remaining == null) {
    actions.append(button('Copy to next month', () => copyBill(bill)));
  }
  row.append(title, price, statusBox, actions);
  return row;
}
function byDueDate(a, b) {
  return a.due_date.localeCompare(b.due_date) || a.name.localeCompare(b.name);
}
async function refresh() {
  const id = ++refreshId;
  const selected = month.value + '-01';
  const from = today();
  const through = new Date(Date.parse(from) + upcomingDays * dayInMilliseconds).toISOString().slice(0, 10);
  let bills = [];
  let comingDue = [];
  let folders = [];
  let requestError;
  let dueError;
  if (!connected && !configuredProject) {
    bills = demoRows.filter((bill) => bill.billing_month === selected);
    comingDue = demoRows.filter((bill) => !bill.paid_at && bill.due_date >= from && bill.due_date <= through);
    folders = demoPeople;
  } else if (user) {
    const [monthResult, folderResult, dueResult] = await Promise.all([
      db.from('bill_entries').select('*').eq('billing_month', selected).order('due_date'),
      db.from('bill_people').select('id,name'),
      db.from('bill_entries').select('*')
        .is('paid_at', null).gte('due_date', from).lte('due_date', through).order('due_date'),
    ]);
    bills = monthResult.data ?? [];
    comingDue = dueResult.data ?? [];
    dueError = dueResult.error;
    folders = folderResult.data ?? [];
    requestError = monthResult.error || (missingPeopleTable(folderResult.error) ? null : folderResult.error);
  }
  if (id !== refreshId) return;
  rows = bills.sort(byDueDate);
  upcoming = comingDue.sort(byDueDate);
  upcomingStart = from;
  upcomingEnd = through;
  upcomingError = dueError;
  people = [...folders].sort((a, b) => a.name.localeCompare(b.name));
  updateAccount();
  renderFolders();
  render();
  if (requestError) throw requestError;
}
async function save(fields, id) {
  if (!connected) {
    const next = id ? demoRows.map((bill) => bill.id === id ? { ...bill, ...fields } : bill)
      : [...demoRows, { id: crypto.randomUUID(), paid_at: null, ...fields }];
    storeDemoBills(next);
    return;
  }
  if (!user) throw new Error('Sign in before saving a bill.');
  const entries = db.from('bill_entries');
  const result = id ? await entries.update(fields).eq('id', id).select('id').single()
    : await entries.insert({ ...fields, user_id: user.id });
  if (result.error) {
    if (result.error.code === 'PGRST204' && result.error.message.includes('reminder_email')) {
      throw new Error('Apply supabase/upgrade-reminder-email.sql to your Supabase project before saving a custom recipient.');
    }
    if (result.error.code === 'PGRST204' && result.error.message.includes('person_ids')) {
      throw new Error('Apply supabase/upgrade-people-folders.sql to your Supabase project before assigning this bill to a person.');
    }
    throw result.error;
  }
}
function storeDemoBills(bills) {
  localStorage.setItem(storageKey, JSON.stringify(bills));
  demoRows = bills;
}
async function markPaid(bill) {
  if (connected) {
    if (!user) throw new Error('Sign in before recording a payment.');
    const { data, error } = await db.rpc('mark_bill_paid', { p_bill_id: bill.id });
    if (!error) return data;
    if (error.code !== 'PGRST202') throw error;
    if (bill.months_remaining > 1) {
      throw new Error('Run supabase/upgrade-auto-installments.sql in your Supabase SQL Editor to enable automatic installments.');
    }
    await save({ paid_at: new Date().toISOString() }, bill.id);
    return null;
  }
  const current = demoRows.find((item) => item.id === bill.id);
  if (!current || current.paid_at) return null;
  const paidAt = new Date().toISOString();
  const bills = demoRows.map((item) => item.id === current.id ? { ...item, paid_at: paidAt } : item);
  const next = current.months_remaining > 1 ? nextBill(current) : null;
  if (next && !hasBillForMonth(bills, next)) {
    bills.push({ ...next, id: crypto.randomUUID(), paid_at: null });
  }
  storeDemoBills(bills);
  return next?.billing_month ?? null;
}
async function removeBill(id) {
  if (!connected && !configuredProject) {
    storeDemoBills(demoRows.filter((bill) => bill.id !== id));
    return;
  }
  if (!user) throw new Error('Sign in before deleting a bill.');
  const { data, error } = await db.from('bill_entries').delete().eq('id', id).select('id').maybeSingle();
  if (error?.code === '42501' || (!error && !data)) {
    throw new Error('Could not delete this bill. If it still appears after refreshing, run supabase/upgrade-delete-bills.sql in your Supabase SQL Editor.');
  }
  if (error) throw error;
}
function edit(bill) {
  editing = bill;
  billForm.reset();
  billForm.querySelector('.error').textContent = '';
  $('#editorTitle').textContent = bill ? 'Edit bill' : 'Add bill';
  $('#deleteBill').hidden = !bill;
  $('#editingMonth').textContent = billingLabel(month.value);
  billForm.elements.due_date.value = bill?.due_date ?? dayOf(month.value, Number(today().slice(-2)));
  if (bill) {
    for (const key of ['name', 'amount', 'months_remaining', 'payment_url', 'reminder_days', 'reminder_email']) {
      billForm.elements[key].value = bill[key] ?? (key === 'reminder_days' ? 'none' : '');
    }
  }
  const selected = bill ? bill.person_ids ?? [] : people.filter((person) => person.id === personFilter).map((person) => person.id);
  renderPersonChoices(selected);
  editor.showModal();
}
function nextBill(bill) {
  const [year, number] = bill.billing_month.split('-').map(Number);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
  // Shift the due date by one calendar month independently of its billing month.
  const [dueYear, dueMonth, dueDay] = bill.due_date.split('-').map(Number);
  const dueMonthNext = new Date(Date.UTC(dueYear, dueMonth, 1)).toISOString().slice(0, 7);
  return {
    series_id: bill.series_id, billing_month: next + '-01', name: bill.name, amount: bill.amount,
    due_date: dayOf(dueMonthNext, dueDay), payment_url: bill.payment_url, reminder_days: bill.reminder_days,
    months_remaining: bill.months_remaining == null ? null : bill.months_remaining - 1,
    ...(bill.reminder_email ? { reminder_email: bill.reminder_email } : {}),
    ...(bill.person_ids?.length ? { person_ids: bill.person_ids } : {}),
  };
}
function hasBillForMonth(bills, entry) {
  return bills.some((bill) => bill.series_id === entry.series_id && bill.billing_month === entry.billing_month);
}
async function copyBill(bill) {
  const fields = nextBill(bill);
  const next = fields.billing_month.slice(0, 7);
  const duplicate = !connected && hasBillForMonth(demoRows, fields);
  if (!duplicate) {
    try { await save(fields); }
    catch (error) { if (error.code !== '23505') throw error; }
  }
  month.value = next;
  setFilter('all');
  await refresh();
  notice('Showing ' + billingLabel(next) + '.');
}
function setFilter(value) {
  filter = value;
  document.querySelectorAll('[data-filter]').forEach((item) => {
    const active = item.dataset.filter === filter;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  });
}
billForm.addEventListener('submit', (event) => {
  event.preventDefault();
  work(event.submitter, async () => {
    const values = new FormData(billForm);
    const form = Object.fromEntries(values);
    const name = form.name.trim();
    if (!name) throw new Error('Enter a bill name.');
    const link = safeLink(form.payment_url);
    if (form.payment_url && !link) throw new Error('Enter an HTTPS biller link.');
    const reminderEmail = form.reminder_email.trim();
    const unavailablePeople = editing?.person_ids?.filter((id) => !people.some((person) => person.id === id)) ?? [];
    const personIds = [...values.getAll('person_ids'), ...unavailablePeople];
    await save({
      name, amount: Number(form.amount), due_date: form.due_date, payment_url: link,
      months_remaining: form.months_remaining ? Number(form.months_remaining) : null,
      reminder_days: form.reminder_days === 'none' ? null : Number(form.reminder_days),
      ...(reminderEmail || editing?.reminder_email ? { reminder_email: reminderEmail || null } : {}),
      ...(personIds.length || editing?.person_ids?.length ? { person_ids: personIds } : {}),
      ...(editing ? {} : { billing_month: month.value + '-01', series_id: crypto.randomUUID() }),
    }, editing?.id);
    editor.close();
    setFilter('all');
    await refresh();
    notice('Bill saved.');
  }, billForm.querySelector('.error'));
});
$('#deleteBill').onclick = () => {
  if (!editing) return;
  const billMonth = billingLabel(editing.billing_month.slice(0, 7));
  $('#deleteDescription').textContent = `Delete “${editing.name}” for ${billMonth}? This can’t be undone.`;
  deleteForm.querySelector('.error').textContent = '';
  deleteDialog.showModal();
};
deleteDialog.addEventListener('cancel', (event) => {
  if (confirmDelete.disabled) event.preventDefault();
});
deleteForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (confirmDelete.disabled || !editing) return;
  work(confirmDelete, async () => {
    const id = editing.id;
    cancelDelete.disabled = true;
    try {
      await removeBill(id);
    } finally {
      cancelDelete.disabled = false;
    }
    deleteDialog.close();
    editor.close();
    editing = undefined;
    rows = rows.filter((bill) => bill.id !== id);
    render();
    $('#billsHeading').focus({ preventScroll: true });
    try {
      await refresh();
      notice('Bill deleted.');
    } catch {
      notice('Bill deleted. Reload to refresh the list.');
    }
  }, deleteForm.querySelector('.error'));
});
personForm.addEventListener('submit', (event) => {
  event.preventDefault();
  work(event.submitter, async () => {
    const name = personForm.elements.name.value.trim();
    if (!name) throw new Error('Enter a name for this folder.');
    const person = await createPerson(name);
    personDialog.close();
    const selected = new FormData(billForm).getAll('person_ids');
    if (!editor.open) {
      personFilter = person.id;
      setFilter('all');
    }
    try {
      await refresh();
    } catch (error) {
      notice(error.message || 'The person was saved. Reload to show the updated folders.');
      return;
    }
    if (editor.open) {
      renderPersonChoices([...selected, person.id]);
      $('#billPeople').querySelector(`input[value="${person.id}"]`)?.focus();
    } else {
      $('#peopleTabs').querySelector('[aria-pressed="true"]')?.focus();
    }
    notice('Person folder created.');
  }, personForm.querySelector('.error'));
});
async function connect(config) {
  const url = safeLink(config.url);
  if (!url) throw new Error('Enter a valid HTTPS Supabase project URL.');
  const key = config.key.trim();
  let publicKey = key.startsWith('sb_publishable_');
  if (!publicKey) {
    try { publicKey = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon'; }
    catch { publicKey = false; }
  }
  if (!publicKey) throw new Error('Use a Supabase publishable key or legacy anon key.');
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2.89.0');
  const client = createClient(url, key);
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  db = client;
  connected = true;
  user = data.session?.user;
  db.auth.onAuthStateChange((_event, session) => {
    if (db !== client) return;
    user = session?.user;
    updateAccount();
    setTimeout(() => refresh().catch((problem) => notice(problem.message)), 0);
  });
  await refresh();
}
const connection = $('#connection');
const login = $('#login');
const settings = $('#settings');
const connectForm = $('#connectForm');
const loginForm = $('#loginForm');
connectForm.addEventListener('submit', (event) => {
  event.preventDefault();
  work(event.submitter, async () => {
    const config = Object.fromEntries(new FormData(connectForm));
    await connect(config);
    localStorage.setItem(configKey, JSON.stringify(config));
    connection.close();
    if (!user) login.showModal();
  }, connectForm.querySelector('.error'));
});
loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  work(event.submitter, async () => {
    const { error } = await db.auth.signInWithPassword(Object.fromEntries(new FormData(loginForm)));
    if (error) throw error;
    loginForm.reset();
    login.close();
  }, loginForm.querySelector('.error'));
});
$('#changeProject').onclick = () => {
  login.close();
  connection.showModal();
};
$('#changeProject').hidden = Boolean(configuredProject);
$('#showQr').onclick = () => qrDialog.showModal();
uploadQr.onclick = () => qrFile.click();
qrFile.addEventListener('change', () => {
  const file = qrFile.files[0];
  qrFile.value = '';
  const account = qrAccount;
  if (!file || !account.owner) return;
  work(uploadQr, async () => {
    if (!qrTypes.has(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) {
      throw new Error('Choose a PNG, JPG, or WebP image up to 5 MB.');
    }
    const { error } = await account.client.storage.from(qrBucket).upload(account.owner + '/payment-qr', file, {
      cacheControl: '0', contentType: file.type, upsert: true,
    });
    if (account !== qrAccount) return;
    if (error) throw new Error(qrStorageMessage(error, error.message));
    setQrImage(file);
    $('#qrStatus').textContent = 'Ready to show or save.';
    notice('Payment QR saved.');
  });
});
$('#account').onclick = (event) => work(event.currentTarget, async () => {
  if (configuredProject && !connected) await connect(configuredProject);
  (user ? settings : connected ? login : connection).showModal();
});
$('#signout').onclick = (event) => work(event.currentTarget, async () => {
  const { error } = await db.auth.signOut();
  if (error) throw error;
  settings.close();
});
$('#new').onclick = () => edit();
$('#newPerson').onclick = openPersonDialog;
document.querySelectorAll('.close').forEach((control) => {
  control.onclick = () => control.closest('dialog').close();
});
document.querySelectorAll('[data-filter]').forEach((control) => {
  control.onclick = () => { setFilter(control.dataset.filter); render(); };
});
month.addEventListener('change', () => {
  if (!month.value) month.value = today().slice(0, 7);
  refresh().catch((error) => notice(error.message));
});
$('#clearSelection').onclick = () => {
  selectedBillIds.clear();
  const checked = document.querySelectorAll('#list .bill-select input:checked');
  checked.forEach((checkbox) => { checkbox.checked = false; });
  updateSelectionTotal();
  checked[0]?.focus();
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && upcomingStart !== today()) {
    refresh().catch((error) => notice(error.message));
  }
});
updateAccount();
await refresh();
const config = configuredProject ?? readLocal(configKey);
if (config) await work($('#account'), () => connect(config));
