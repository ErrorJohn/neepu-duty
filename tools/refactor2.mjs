import fs from 'node:fs';
let t = fs.readFileSync('lib/app.mjs', 'utf8');

t = t.replace(`  function emptyGroup() {
    return { createdAt: new Date().toISOString(), members: new Map() };
  }`,
`  function emptyGroup() {
    // overrides: { [week]: { "1-第二大节": ["姓名", ...] } } —— 管理员手动调整
    return { createdAt: new Date().toISOString(), members: new Map(), overrides: {} };
  }`);

t = t.replace(`      return {
        createdAt: value.createdAt || new Date().toISOString(),
        members: new Map(Object.entries(value.members))
      };`,
`      return {
        createdAt: value.createdAt || new Date().toISOString(),
        members: new Map(Object.entries(value.members)),
        overrides: normalizeOverrides(value.overrides)
      };`);

t = t.replace(`    return { createdAt: new Date().toISOString(), members };
  }`,
`    return { createdAt: new Date().toISOString(), members, overrides: {} };
  }

  // overrides 结构校验：{ "9": { "1-第二大节": ["甲","乙"] } }
  function normalizeOverrides(value) {
    const out = {};
    if (!value || typeof value !== 'object') return out;
    for (const [week, slots] of Object.entries(value)) {
      if (!/^\\d{1,2}$/.test(week) || !slots || typeof slots !== 'object') continue;
      const cleaned = {};
      for (const [key, names] of Object.entries(slots)) {
        if (!Array.isArray(names)) continue;
        const list = names.filter(n => typeof n === 'string').slice(0, 3);
        if (list.length) cleaned[key] = list;
      }
      if (Object.keys(cleaned).length) out[week] = cleaned;
    }
    return out;
  }`);

t = t.replace(`    const members = new Map();
    let createdAt = '';
    for (const value of entries.map(([, v]) => normalizeGroup(v))) {
      if (!createdAt) createdAt = value.createdAt;
      for (const [name, member] of value.members) {
        if (!members.has(name)) members.set(name, member);
      }
    }
    return { createdAt: createdAt || new Date().toISOString(), members };`,
`    const members = new Map();
    const overrides = {};
    let createdAt = '';
    for (const value of entries.map(([, v]) => normalizeGroup(v))) {
      if (!createdAt) createdAt = value.createdAt;
      for (const [name, member] of value.members) {
        if (!members.has(name)) members.set(name, member);
      }
      for (const [week, slots] of Object.entries(value.overrides || {})) {
        overrides[week] = { ...(overrides[week] || {}), ...slots };
      }
    }
    return { createdAt: createdAt || new Date().toISOString(), members, overrides };`);

fs.writeFileSync('lib/app.mjs', t);
console.log('group override storage added');
