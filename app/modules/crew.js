// Crew directory: the freelancers and part-time team Tony calls on. No logins, no pay here.
import { listRows, saveRow, deleteRow } from '../data.js';
import { withTimeout } from '../utils.js';
import { e, empty, field, setBusy } from './records.js';
import { readable } from '../refs.js';
import { loadSkills, levelOf, LEVELS } from '../skills.js';

let selected = null, skillFilter = '';

function editor(x, ctx) {
  const has = s => (x?.skills || []).includes(s);
  return `<form id="crew-form" class="record-form" data-id="${x?.id || ''}"><div class="form-title span-2"><div><p class="eyebrow">${x ? 'CREW MEMBER' : 'NEW CREW MEMBER'}</p><h2>${x ? e(x.name) : 'Add a person'}</h2></div></div>
   ${field('name', 'Full name', x?.name, { required: true })}${field('phone', 'Phone / WhatsApp', x?.phone)}${field('email', 'Email', x?.email, { type: 'email' })}
   <label class="check-label"><input type="checkbox" name="active" ${x?.active === false ? '' : 'checked'}> Available for new projects</label>
   <div class="span-2"><p class="eyebrow skills-head">SKILLS AND LEVEL</p><p class="muted small-note">Tick what this person can do, then say how strong they are: Learning (still being trained), Solid (can be sent alone) or Lead (can run it and train others).</p>${ctx.skills.map(([dept, list]) => `<p class="eyebrow skills-head dept-head">${e(dept)}</p><div class="skill-grid">${list.map(sk => `<div class="skill skill-lvl"><label><input type="checkbox" name="skill" value="${e(sk)}" ${has(sk) ? 'checked' : ''}><span>${e(sk)}</span></label><select class="mini-select" data-lvl="${e(sk)}" ${has(sk) ? '' : 'hidden'}>${LEVELS.map(([k, l]) => `<option value="${k}"${(x ? levelOf(x, sk) : 'solid') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}</div>`).join('')}
   ${ctx.canAddSkill ? `<details class="more"><summary>+ Add a skill that is not in the list</summary><div class="record-form"><label>Skill name<input type="text" data-newskill-name placeholder="e.g. Fog and haze machine operator"></label><label>Department<select data-newskill-dept>${ctx.skills.map(([d]) => `<option>${e(d)}</option>`).join('')}</select></label><div class="form-actions span-2"><button type="button" class="button secondary" data-addskill>Add skill to the list</button></div></div></details>` : ''}</div>
   ${x ? `<div class="span-2"><p class="eyebrow skills-head">RECENT JOBS</p>${ctx.history.length ? ctx.history.map(h => `<p class="history">${e(h.role)} · ${readable(h.starts_at)}</p>`).join('') : '<p class="muted small-note">No projects yet.</p>'}</div>` : ''}
   <div class="form-actions span-2"><button class="button primary" type="submit">Save</button><button class="button secondary" type="button" data-cancel>Cancel</button>${x && ctx.identity.role === 'owner' ? '<button class="button danger" type="button" data-delete>Delete</button>' : ''}</div></form>`;
}
// Who can do what, by department. Gaps (nobody yet) are shown so Tony knows what to train or hire.
function skillMatrix(crew, skills) {
  const people = crew.filter(c => c.active);
  return `<div class="skill-matrix"><p class="eyebrow skills-head">WHO CAN DO WHAT</p>${skills.map(([d, list]) => `<p class="eyebrow skills-head dept-head">${e(d)}</p>${list.map(sk => { const have = people.filter(c => (c.skills || []).includes(sk)); return `<p class="matrix-row"><b>${e(sk)}</b> ${have.length ? have.map(c => e(c.name) + (levelOf(c, sk) === 'lead' ? ' ★' : levelOf(c, sk) === 'learning' ? ' (learning)' : '')).join(', ') : '<span class="override">Nobody yet</span>'}</p>`; }).join('')}`).join('')}</div>`;
}
async function draw(context) {
  const { client, host } = context;
  host.innerHTML = '<div class="module-loading">Loading crew…</div>';
  try {
    const [crew, skills] = await Promise.all([listRows(client, 'crew', 'name', true), loadSkills(client)]);
    const cur = crew.find(c => c.id === selected);
    let history = [];
    if (cur) { const { data } = await withTimeout(client.from('job_crew').select('role,starts_at').eq('crew_id', cur.id).order('starts_at', { ascending: false }).limit(8)); history = data || []; }
    context.ctx = { ...context, crew, history, skills, canAddSkill: ['owner', 'director'].includes(context.identity?.role) };
    host.innerHTML = `<div class="module-toolbar"><div><strong>${crew.filter(c => c.active).length} people available</strong><span>Your freelancers and part-time team</span></div><button class="button primary" data-new>Add person</button></div>
     <div class="records-layout"><section class="record-list">${crew.length ? `<label class="skill-filter"><span class="muted small-note">Find by skill</span><select data-skillfilter><option value="">Everyone</option>${skills.map(([d, l]) => `<optgroup label="${e(d)}">${l.map(sk => `<option value="${e(sk)}"${skillFilter === sk ? ' selected' : ''}>${e(sk)}</option>`).join('')}</optgroup>`).join('')}</select></label>` : ''}${crew.length ? crew.filter(c => !skillFilter || (c.skills || []).includes(skillFilter)).map(c => `<button class="record-card${c.id === selected ? ' active' : ''}" data-row="${c.id}"><span><strong>${e(c.name)}</strong><small>${e((c.skills || []).map(sk => sk + (levelOf(c, sk) === 'lead' ? ' (lead)' : levelOf(c, sk) === 'learning' ? ' (learning)' : '')).join(', ') || c.phone || 'No skills recorded')}</small></span>${c.active ? '' : '<span><em class="overdue">Unavailable</em></span>'}</button>`).join('') : empty('No crew yet. Add the people you usually hire.')}</section>
     <section class="record-editor">${selected === 'new' ? editor(null, context.ctx) : cur ? editor(cur, context.ctx) : '<div class="select-prompt"><h2>Your crew</h2><p>Add each person once, tick their skills, then assign them to projects and send their call sheet on WhatsApp in one tap.</p></div>' + skillMatrix(crew, skills)}</section></div>`;
    bind(context);
  } catch (err) { host.innerHTML = `<div class="error-panel"><strong>Crew could not be loaded.</strong><p>${e(err.message)}</p><button class="button secondary" data-retry>Try again</button></div>`; bind(context); }
}
function bind(context) {
  const { host, client, notify } = context;
  const run = async (fn, ok) => { try { await fn(); if (ok) notify(ok); await draw(context); } catch (err) { notify(err.message); } };
  host.querySelector('[data-retry]')?.addEventListener('click', () => draw(context));
  host.querySelector('[data-new]')?.addEventListener('click', () => { selected = 'new'; draw(context); });
  host.querySelectorAll('[data-row]').forEach(b => b.addEventListener('click', () => { selected = b.dataset.row; draw(context); }));
  host.querySelector('[data-cancel]')?.addEventListener('click', () => { selected = null; draw(context); });
  host.querySelector('[data-skillfilter]')?.addEventListener('change', ev => { skillFilter = ev.target.value; draw(context); });
  const f = host.querySelector('#crew-form'); if (!f) return;
  f.querySelectorAll('input[name=skill]').forEach(cb => cb.addEventListener('change', () => { const sel = f.querySelector(`[data-lvl="${CSS.escape(cb.value)}"]`); if (sel) sel.hidden = !cb.checked; }));
  f.querySelector('[data-addskill]')?.addEventListener('click', () => { const nm = f.querySelector('[data-newskill-name]').value.trim(), dept = f.querySelector('[data-newskill-dept]').value; if (!nm) { notify('Type the skill name.'); return; }
    run(async () => { await saveRow(client, 'skills', { name: nm, department: dept, sort: 900 }, null); }, 'Skill added. Tick it on the person.'); });
  f.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(f); setBusy(f, true);
    run(async () => { const s = await saveRow(client, 'crew', { name: fd.get('name').trim(), phone: fd.get('phone').trim() || null, email: fd.get('email').trim() || null, active: fd.get('active') === 'on', skills: fd.getAll('skill'), skill_levels: Object.fromEntries(fd.getAll('skill').map(sk => [sk, (f.querySelector(`[data-lvl="${CSS.escape(sk)}"]`) || {}).value || 'solid'])) }, f.dataset.id || null); selected = s.id; }, 'Saved.'); });
  f.querySelector('[data-delete]')?.addEventListener('click', () => { if (confirm('Delete this person? If they worked on past projects, mark them unavailable instead.')) run(async () => { await deleteRow(client, 'crew', f.dataset.id); selected = null; }, 'Deleted.'); });
}
export async function mountCrew(context) { selected = null; await draw(context); }
