(function () {
  'use strict';

  const E = window.WB.engine;
  const meterCaliber = 'caliber' + 'Mm';
  const fields = { company: 'company', admin: 'adminCode', org: 'org', nature: 'nature', industry: 'industry', [meterCaliber]: 'caliber', booklet: 'booklet', meterType: 'meterType', team: 'team', line: 'line', unitId: 'unitId' };
  const order = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'zh-CN');
  const col = (key, label, unit, dec) => ({ key, label, unit, dec });
  const stat = (label, value, unit, dec = 0) => ({ label, value, unit, dec });

  // These source rows carry the same query dimensions as the sales facts. Apply
  // the filters directly so records without a corresponding fact remain eligible.
  function records(name, f) {
    const org = window.WBOrg;
    const nodeIds = f.orgNodeId && org.descendantsSet(f.orgNodeId);
    const matching = Object.entries(fields).filter(([key]) => f[key]);
    return E.scopedRows(name).filter(r => (!f.orgNodeId || r.orgNodeId === f.orgNodeId || nodeIds?.has(r.orgNodeId)) &&
      (!f.functional || r.functionalZones?.includes(f.functional)) &&
      matching.every(([key, field]) => String(f[key]) === String(r[field])));
  }

  function billRows(f) {
    const months = new Set(E.periods(f));
    return records('bills', f).filter(r => months.has(r.billingMonth || r.period));
  }
  function paidBy(row, month) {
    return row.paidAt && month && row.paidAt.slice(0, 7) <= month ? row.received : 0;
  }

  function readTasks(f) {
    const periods = new Set(E.periods(f));
    const natural = f.caliber === '财务自然月';
    return records('readTasks', f).filter(r => {
      const month = String(r.dueDate || '').slice(0, 7);
      return periods.has(natural ? month : r.period || month);
    });
  }

  function taskBuckets(tasks, dim) {
    const org = window.WBOrg;
    const byId = new Map();
    for (const r of tasks) {
      const id = dim === 'line' ? (r.lineKey || r.orgNodeId) : r.orgNodeId;
      if (!id) continue;
      let bucket = byId.get(id);
      if (!bucket) {
        const node = org.get(r.orgNodeId);
        const label = dim === 'line' ? r.line : node?.name;
        bucket = { name: label || '未提供', nodeId: node?.id, rows: [] };
        byId.set(id, bucket);
      }
      bucket.rows.push(r);
    }
    const names = new Map();
    for (const b of byId.values()) names.set(b.name, (names.get(b.name) || 0) + 1);
    for (const [id, b] of byId) {
      if (names.get(b.name) > 1) b.name += '（' + (b.nodeId ? org.pathNames(b.nodeId).slice(1, -1).join(' / ') || id : id) + '）';
    }
    return [...byId.values()];
  }

  const taskTypes = {
    readRate: { hit: '抄见数', issue: '未抄见', includes: r => r.status !== '已抄' },
    arrivalRate: { hit: '到位数', issue: '未到位或无到位证据', includes: r => r.arrived !== true },
    estimateRate: { hit: '估抄数', issue: '估抄', includes: r => r.estimated || r.status === '估抄' }
  };
  const billTypes = { 'charge.arNature': 'amount', 'charge.recvNature': 'received' };

  function keys(c, index) {
    const row = c.result.rows[index];
    if (!row?._raw?.length) return [];
    if (taskTypes[c.item.type]) return c.item.type === 'estimateRate' ? ['rate', 'total', 'num', 'unread'] : ['rate', 'total', 'num'];
    if (c.item.type === 'meterOnline') return ['rate', 'offline', 'online', 'total'];
    if (c.item.type === 'remoteBill') return ['rate', 'missing', 'late', 'expected', 'pushed', 'billed'];
    if (billTypes[c.item.id]) return ['value', 'count'];
    if (c.item.id === 'charge.cum' || c.item.id === 'charge.compare') return ['charge_rate', 'receivable', 'received'].filter(k => Number.isFinite(row[k]));
    if (c.item.id === 'price.compare' && Number.isFinite(row.avg_price) && row.sold_vol > 0) return ['avg_price'];
    if (c.item.id === 'meter.booklet' || c.item.id === 'meter.bookNew') return ['count'];
    if (['meterInfo', 'meterCategory', 'meterSwapCount'].includes(c.item.type)) return ['count'];
    return [];
  }

  function baseModel(c, row, key) {
    return {
      point: row.name,
      series: c.result.chart?.series.find(s => s.key === key)?.name || c.result.columns.find(col => col.key === key)?.label || c.item.label,
      period: c.result.periodLabel,
      scope: row.nodeId ? window.WBOrg.pathNames(row.nodeId).join(' / ') : undefined,
      sourceRows: row._raw,
      mode: 'list'
    };
  }

  function taskDetail(c, row, key, model) {
    const rule = taskTypes[c.item.type];
    const isHit = c.item.type === 'readRate' ? r => r.status === '已抄' :
      c.item.type === 'arrivalRate' ? r => r.arrived === true : rule.includes;
    const source = key === 'num' ? row._raw.filter(isHit) : key === 'total' ? row._raw : row._raw.filter(key === 'unread' ? r => r.status !== '已抄' : rule.includes);
    const byDistance = (a, b) => (b.gpsDistanceMeters ?? -1) - (a.gpsDistanceMeters ?? -1);
    const rows = [...source].sort((a, b) => (c.item.type === 'arrivalRate' && key === 'rate' ? byDistance(a, b) : 0) || order(a.dueDate, b.dueDate) || order(a.id, b.id)).map(r => ({
      id: r.id, account: r.card, due: r.dueDate, period: r.period, status: r.status, estimated: rule === taskTypes.estimateRate && rule.includes(r),
      evidence: r.arrived == null ? '无到位证据' : r.arrived ? '已到位' : '未到位', distance: r.gpsDistanceMeters
    }));
    const issue = key === 'num' ? rule.hit : key === 'total' ? '应抄任务' : key === 'unread' ? '未抄见' : rule.issue;
    const columns = [col('id', '任务编号'), col('account', '户号'), col('period', '业务账期'), col('due', '应抄日期'), col('status', '抄表状态')];
    if (c.item.type === 'arrivalRate') columns.push(col('evidence', '到位状态'), col('distance', '定位偏差', 'm', 0));
    return { ...model, columns, rows, total: rows.length, countLabel: '条任务', summary: [stat('应抄数', row.total, '条'), stat(rule.hit, row.num, '条'), stat(c.result.chart.series[0].name, row.rate, '%', 2)],
      note: (rows.length ? '当前显示' : '当前没有') + issue + '记录。' + (c.item.type === 'arrivalRate' ? '无到位证据的任务在明细中单独标记。' : '') };
  }

  function onlineDetail(c, row, key, model) {
    const month = c.result.snapshotMonth;
    const online = r => r.lastCommunication?.slice(0, 7) === month;
    const meters = new Map(E.scopedRows('meterInventory').map(m => [m.userId, m]));
    const raw = key === 'total' ? row._raw : row._raw.filter(r => key === 'online' ? online(r) : !online(r));
    const rows = [...raw].sort((a, b) => order(a.lastCommunication, b.lastCommunication) || order(a.id, b.id)).map(r => ({
      account: r.card, meter: meters.get(r.userId)?.meterId, last: r.lastCommunication, status: online(r) ? '在线' : '离线'
    }));
    const columns = [col('meter', '水表'), col('account', '户号'), col('last', '最近通讯时间'), col('status', '状态')];
    return { ...model, period: '通讯快照 ' + month, rows, columns, total: rows.length, countLabel: '条通讯记录', summary: [stat('远传表数', row.total, '台'), stat('在线', row.online, '台'), stat('离线', row.offline, '台'), stat('在线率', row.rate, '%', 2)],
      note: (key === 'rate' || key === 'offline' ? (rows.length ? '离线对象按最近通讯时间从早到晚排列。' : '当前切片离线 0 台。') : '') + '原型按每户最新通讯记录统计。' };
  }

  function pushDetail(c, row, key, model) {
    const late = r => r.pushedAt && Date.parse(r.pushedAt) > Date.parse(r.dueAt || (r.period + '-01T00:00:00'));
    const match = { missing: r => !r.pushedAt, late, pushed: r => !!r.pushedAt, billed: r => !!r.billedAt, rate: r => !r.pushedAt || late(r) }[key];
    const raw = match ? row._raw.filter(match) : row._raw;
    const rows = [...raw].sort((a, b) => order(a.dueAt, b.dueAt) || order(a.id, b.id)).map(r => ({
      account: r.accountId, due: r.dueAt, pushed: r.pushedAt, billed: r.billedAt, status: !r.pushedAt ? '缺失' : late(r) ? '延迟' : '正常'
    }));
    return { ...model, rows, columns: [col('account', '户号'), col('due', '应推送时间'), col('pushed', '实推时间'), col('billed', '开账时间'), col('status', '推送状态')],
      total: rows.length, countLabel: '条推送事件', summary: [stat('应推送', row.expected, '条'), stat('已推送', row.pushed, '条'), stat('缺失', row.missing, '条'), stat('延迟', row.late, '条'), stat('推送率', row.rate, '%', 2)],
      note: '推送率按已推送与应推送计算。开账时间用于核对已开账记录。' };
  }

  function billDetail(c, row, key, f, model) {
    const amount = billTypes[c.item.id];
    const cutoff = f.month || f.end;
    const valueOf = amount === 'received' ? r => paidBy(r, cutoff) : r => r.amount;
    const label = amount === 'received' ? '实收水费' : '应收账款';
    const raw = row._raw;
    const summary = [stat(label, row.value, '元', 2), stat('账单', raw.length, '笔')];
    const note = amount === 'received' ? '按开账月选择账单，实收观察截至 ' + cutoff + ' 月末。' : '按开账月选择账单，金额为应收本金。';
    if (key === 'count') {
      const rows = [...raw].sort((a, b) => order(b.billingMonth, a.billingMonth) || order(a.id, b.id)).map(r => ({ id: r.id, account: r.card, period: r.billingMonth || r.period, value: valueOf(r), paid: r.paidAt && r.paidAt.slice(0, 7) <= cutoff ? r.paidAt : null }));
      return { ...model, rows, columns: [col('id', '账单编号'), col('account', '户号'), col('period', '开账月'), col('value', label, '元', 2), col('paid', '收款日期')], total: rows.length, summary, note, countLabel: '笔账单' };
    }
    const byAccount = new Map();
    for (const bill of raw) {
      const entry = byAccount.get(bill.card) || { account: bill.card, cents: 0, count: 0 };
      entry.cents += Math.round(valueOf(bill) * 100);
      entry.count++;
      byAccount.set(bill.card, entry);
    }
    const rows = [...byAccount.values()].sort((a, b) => b.cents - a.cents || order(a.account, b.account)).map(r => ({ ...r, value: r.cents / 100 }));
    return { ...model, mode: 'top', rows, columns: [col('account', '户号'), col('value', label, '元', 2), col('count', '账单数', '笔', 0)], total: byAccount.size, summary, note, countLabel: '户' };
  }

  function factAccounts(raw, measures) {
    const accounts = new Map();
    for (const fact of raw) {
      if (fact.accountId == null) continue;
      let account = accounts.get(fact.accountId);
      if (!account) {
        account = { account: fact.accountId };
        measures.forEach(k => { account[k] = 0; });
        accounts.set(fact.accountId, account);
      }
      measures.forEach(k => { if (Number.isFinite(fact[k])) account[k] += fact[k]; });
    }
    return [...accounts.values()];
  }

  function collectionDetail(row, key, model) {
    const principal = row.receivable;
    const received = row.received;
    const accounts = factAccounts(row._raw, ['receivable_principal', 'received_principal']);
    for (const r of accounts) r.gap = Math.round((r.receivable_principal - r.received_principal) * 100) / 100;
    const sortKey = { charge_rate: 'gap', receivable: 'receivable_principal', received: 'received_principal' }[key];
    const candidates = accounts.filter(r => r[sortKey] > 0).sort((a, b) => b[sortKey] - a[sortKey] || order(a.account, b.account));
    return { ...model, mode: 'top', rows: candidates, total: candidates.length, countLabel: '户',
      columns: [col('account', '户号'), col('receivable_principal', '应收水费', '元', 2), col('received_principal', '实收水费', '元', 2), col('gap', '欠收差额', '元', 2)],
      summary: [stat('应收水费', principal, '元', 2), stat('实收水费', received, '元', 2), stat('收费率', row.charge_rate, '%', 2)],
      note: key === 'charge_rate' ? '按欠收差额降序，比例使用当前图点的完整应收、实收。' : '按所选金额降序，金额沿用本图的结算事实口径。' };
  }

  function priceDetail(row, f, model) {
    const whole = E.aggregate(E.filterFacts(f), f);
    if (!(whole.sold_vol > 0)) return null;
    const average = whole.water_revenue / whole.sold_vol;
    const candidates = factAccounts(row._raw, ['sold_vol', 'water_revenue']).filter(r => r.sold_vol > 0);
    for (const r of candidates) {
      r.price = r.water_revenue / r.sold_vol;
      r.effect = (r.water_revenue - average * r.sold_vol) / whole.sold_vol;
    }
    candidates.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || order(a.account, b.account));
    return { ...model, mode: 'top', rows: candidates, total: candidates.length, countLabel: '户',
      columns: [col('account', '户号'), col('sold_vol', '售水量', 'm³', 0), col('water_revenue', '水费收入', '元', 2), col('price', '综合单价', '元/m³', 3), col('effect', '加权影响', '元/m³', 6)],
      summary: [stat('所选对象综合单价', row.avg_price, '元/m³', 3), stat('当前范围综合单价', average, '元/m³', 3), stat('当前范围售水量', whole.sold_vol, 'm³')],
      note: '以当前范围加权均价为基准，按户加权影响的绝对值降序，保留推高或拉低的符号。' };
  }

  function bookletDetail(c, row, model) {
    const enroll = c.item.id === 'meter.bookNew';
    const columns = enroll ? [col('account', '户号'), col('booklet', '入册册本'), col('date', '入册日期')] : [col('account', '户号'), col('name', '用户名称'), col('booklet', '册本')];
    const rows = [...row._raw].sort((a, b) => (enroll ? order(b.eventAt, a.eventAt) : 0) || order(a.unified_code || a.accountId || a.id, b.unified_code || b.accountId || b.id)).map(r => ({
      account: r.unified_code || r.accountId, name: r.name, booklet: enroll ? r.afterBooklet : r.booklet, date: r.eventAt
    }));
    return { ...model, columns, rows, total: rows.length, countLabel: enroll ? '条入册事件' : '户', summary: [stat(enroll ? '入册事件' : '册本户数', row.count, enroll ? '条' : '户')],
      note: enroll ? '使用独立的入册事件，按入册时间倒序。' : '按户号查看册本名册。抄表频次字段暂无来源。' };
  }

  function meterListDetail(c, row, model) {
    const events = c.item.type === 'meterSwapCount';
    const columns = events
      ? [col('date', '换表日期'), col('account', '户号'), col('oldMeter', '旧表'), col('newMeter', '新表'), col('type', '换表类型')]
      : [col('meter', '表号'), col('barcode', '条码'), col('type', '水表类型'), col('manufacturer', '水表厂家'), col('date', '安装日期'), col('status', '状态'), col('account', '关联户号')];
    const rows = [...row._raw].sort((a, b) => (events ? order(b.date, a.date) : 0) || order(a.meterId || a.id, b.meterId || b.id)).map(r => events
      ? { date: r.date, account: r.card, oldMeter: r.oldMeter, newMeter: r.newMeter, type: r.type }
      : { meter: r.meterId, barcode: r.barcode, type: r.meterType, manufacturer: r.manufacturer, date: r.installDate, status: r.status, account: window.WB_DATA.userIndex.get(r.userId)?.unified_code });
    return { ...model, period: events ? model.period : '当前水表台账快照', columns, rows, total: rows.length, countLabel: events ? '条换表事件' : '台',
      summary: [stat(events ? '换表事件' : '水表数', row.count, events ? '次' : '台')],
      note: events ? '按换表日期倒序。厂家分类沿用原型台账关联，装入或拆下厂家归属待确认。' : '按表号列出当前快照。历史装拆和状态变化暂无完整来源。' };
  }

  function detail(c, index, key, f) {
    if (!keys(c, index).includes(key)) return null;
    const row = c.result.rows[index];
    if (!row._raw.every(r => window.WBAccess.ownsRow(r))) return null;
    const model = baseModel(c, row, key);
    if (taskTypes[c.item.type]) return taskDetail(c, row, key, model);
    if (c.item.type === 'meterOnline') return onlineDetail(c, row, key, model);
    if (c.item.type === 'remoteBill') return pushDetail(c, row, key, model);
    if (c.item.id === 'charge.cum' || c.item.id === 'charge.compare') return collectionDetail(row, key, model);
    if (c.item.id === 'price.compare') return priceDetail(row, f, model);
    if (c.item.id === 'meter.booklet' || c.item.id === 'meter.bookNew') return bookletDetail(c, row, model);
    if (['meterInfo', 'meterCategory', 'meterSwapCount'].includes(c.item.type)) return meterListDetail(c, row, model);
    return billDetail(c, row, key, f, model);
  }

  window.WBPointSupplement = Object.freeze({ keys, detail, records, billRows, paidBy, readTasks, taskBuckets });
})();