/**
 * Pure policy helpers for deciding whether a customer/supplier record can be
 * permanently deleted or must be archived (`inactive: true`) to preserve history.
 */

function normText(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function findCustomerLinks(customer, data = {}) {
  const id = String(customer?.id ?? '').trim();
  const normName = normText(customer?.name);

  const sales = Array.isArray(data.sales) ? data.sales : [];
  const transactions = Array.isArray(data.transactions) ? data.transactions : [];
  const repairs = Array.isArray(data.repairs) ? data.repairs : [];
  const installments = Array.isArray(data.installments) ? data.installments : [];

  const linkedSales = sales.filter(
    (s) => s && (s.customerId === id || (normName && normText(s.customerName) === normName))
  ).length;
  const linkedTransactions = transactions.filter(
    (t) =>
      t &&
      ((t.customerId && t.customerId === id) ||
        (t.partyId && t.partyId === id) ||
        (normName && normText(t.partyName) === normName))
  ).length;
  const linkedRepairs = repairs.filter(
    (r) => r && ((r.customerId && r.customerId === id) || (normName && normText(r.customerName) === normName))
  ).length;
  const linkedInstallments = installments.filter(
    (inst) =>
      inst &&
      (inst.customerId === id || (normName && normText(inst.customerName) === normName))
  ).length;

  const balance = Number(customer?.balance) || 0;
  const hasBalance = Math.abs(balance) > 0.01;
  const totalLinks = linkedSales + linkedTransactions + linkedRepairs + linkedInstallments;

  return {
    hasBalance,
    balance,
    linkedSales,
    linkedTransactions,
    linkedRepairs,
    linkedInstallments,
    totalLinks,
    shouldArchive: hasBalance || totalLinks > 0,
  };
}

export function getCustomerArchiveAction(customer, data = {}) {
  const links = findCustomerLinks(customer, data);
  if (links.shouldArchive) {
    return {
      mode: 'archive',
      links,
    };
  }
  return {
    mode: 'delete',
    links,
  };
}
