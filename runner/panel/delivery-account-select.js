// Home and L4 use the same tab's selection as L1. Queue rows retain their own account.
(() => {
  const select = document.getElementById('deliveryAccountSelect');
  const key = 'delivery.active-tier.v1';
  const notify = () => document.dispatchEvent(new Event('delivery-account-selected'));
  async function load() {
    select.disabled = true;
    try {
      const response = await fetch('/api/accsets?view=choices');
      const result = await response.json();
      if (!response.ok || !result.ok) throw Error('账户读取失败');
      select.replaceChildren(new Option('请选择投放账户', ''));
      for (const choice of result.choices) {
        const option = new Option(choice.label + (choice.value.startsWith('nb:') ? '（NB）' : '（常规）'), choice.value);
        option.dataset.operator = choice.operator || choice.label;
        select.add(option);
      }
      select.value = sessionStorage.getItem(key) || '';
      if (select.selectedIndex < 0) select.selectedIndex = 0;
      select.disabled = false;
      notify();
    } catch {
      select.replaceChildren(new Option('账户读取失败', ''));
    }
  }
  select.addEventListener('change', () => {
    sessionStorage.setItem(key, select.value);
    notify();
  });
  window.addEventListener('pageshow', load);
})();
