// Team access (owner and director): invite a person, give a role, switch a login off or on, set the equipment flag.
// Logins are made by the staff-admin edge function (only the server side may create them). By default the invite is a link that a person sends on WhatsApp
// (nothing goes out by itself); an invite email is optional and needs the Supabase email settings.
import { e, empty } from './records.js';
import { ROLES } from '../roles.js';
import { whatsappTo } from '../refs.js';
import { withTimeout } from '../utils.js';

export const ROLE_HELP = { director: 'Sees money and projects. Cannot change settings.', production_lead: 'Runs the work. Never sees prices or money.', staff: 'Crew login. Sees only their own jobs, the team and the kit. No clients, no money.' };

async function call(client, body) {
  const { data, error } = await client.functions.invoke('staff-admin', { body });
  if (error) { let m = 'Something went wrong. Please try again.'; try { m = (await error.context.json()).error || m; } catch { /* keep the plain message */ } throw new Error(m); }
  if (!data?.ok) throw new Error(data?.error || 'Something went wrong.');
  return data;
}

export async function mountAccess(context) {
  const { client, host, notify } = context;
  let lastLink = null;
  const draw = async () => {
    try {
      const [res, crewRes] = await Promise.all([call(client, { action: 'list' }), withTimeout(client.from('crew').select('id,name,phone').eq('active', true).order('name'))]);
      const crew = crewRes.data || [], linked = new Set(res.people.map(p => p.crew_id).filter(Boolean)), free = crew.filter(c => !linked.has(c.id));
      host.innerHTML = `<section class="panel"><div class="panel-heading"><h2>Invite a person</h2><span class="subtle-label">They set their own password</span></div>
        <form id="invite" class="record-form"><label>Full name<input name="name" required minlength="2" maxlength="120"></label><label>Email<input name="email" type="email" required></label>
         <label>Role<select name="role">${res.can_assign.map(r => `<option value="${r}"${r === 'staff' ? ' selected' : ''}>${e(ROLES[r])}</option>`).join('')}</select><small data-rolehelp>${e(ROLE_HELP.staff)}</small></label>
         <div data-staffonly><label>Crew member<select name="crew_id"><option value="">New crew member (use the name above)</option>${free.map(c => `<option value="${c.id}">${e(c.name)}</option>`).join('')}</select></label>
          <label class="check-label"><input type="checkbox" name="equip"> Also manages equipment (can check kit out and in on any job, and mark damaged or missing)</label></div>
         <label>Phone (to send the link on WhatsApp)<input name="phone" type="tel"></label>
         <label class="check-label"><input type="checkbox" name="mail"> Also send an invite email (needs the Supabase email settings; the link always works)</label>
         <div class="form-actions"><button class="button primary" type="submit">Create login</button></div></form>
        ${lastLink ? `<div class="panel-note" data-newlink><strong>Send this to ${e(lastLink.name)}</strong><p>This link lets them choose a password. It is shown only now. Tap WhatsApp to prepare the message; you press send.</p><div class="form-actions"><button type="button" class="button primary" data-wa>WhatsApp</button><button type="button" class="button secondary" data-copy>Copy link</button></div></div>` : ''}</section>
       <section class="panel"><div class="panel-heading"><h2>People with a login</h2><span class="subtle-label">${res.people.length}</span></div>
        ${res.people.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Role</th><th>Equipment</th><th>Status</th><th></th></tr></thead><tbody>${res.people.map(p => {
          const mine = p.is_me || p.role === 'owner' || (!res.can_assign.includes(p.role)); return `<tr><td><strong>${e(p.name || p.crew_name || p.email)}</strong><small>${e(p.email)}</small></td><td>${e(ROLES[p.role] || p.role)}</td>
          <td>${p.role === 'staff' ? `<label class="check-label"><input type="checkbox" data-eq="${p.user_id}"${p.can_manage_equipment ? ' checked' : ''}${mine ? ' disabled' : ''}> manager</label>` : ''}</td>
          <td><em class="status ${p.active ? 'ok' : ''}">${!p.active ? 'Switched off' : p.password_set === false ? 'Not set up yet' : 'Active'}</em></td><td class="row-actions">${mine ? '' : `${p.active ? `<button type="button" class="button secondary" data-relink="${p.user_id}" data-name="${e(p.name || p.crew_name || '')}">New link</button>` : ''}<button type="button" class="button secondary" data-active="${p.user_id}" data-to="${p.active ? 'off' : 'on'}">${p.active ? 'Switch off' : 'Switch on'}</button>`}</td></tr>`; }).join('')}</tbody></table></div>` : empty('No one yet.')}</section>`;
      const f = host.querySelector('#invite'), sync = () => { host.querySelector('[data-staffonly]').hidden = f.role.value !== 'staff'; host.querySelector('[data-rolehelp]').textContent = ROLE_HELP[f.role.value] || ''; };
      f.role.addEventListener('change', sync); sync();
      f.addEventListener('submit', async ev => {
        ev.preventDefault(); const b = f.querySelector('button[type=submit]'); b.disabled = true;
        try {
          const r = await call(client, { action: 'invite', name: f.name.value.trim(), email: f.email.value.trim(), role: f.role.value, crew_id: f.crew_id.value || null, can_manage_equipment: f.equip.checked, phone: f.phone.value.trim() || null, send_email: f.mail.checked, redirect_to: new URL('./setup.html', location.href).href });
          lastLink = r.link ? { name: f.name.value.trim(), link: r.link, phone: f.phone.value.trim() } : null; notify(r.link ? 'Login created. Send them the link.' : 'Login created. The invite email is on its way.'); await draw();
        } catch (err) { notify(err.message); b.disabled = false; }
      });
      host.querySelectorAll('[data-relink]').forEach(b => b.addEventListener('click', async () => {
        b.disabled = true;
        try { const r = await call(client, { action: 'relink', user_id: b.dataset.relink, redirect_to: new URL('./setup.html', location.href).href }); lastLink = { name: b.dataset.name || 'there', link: r.link, phone: '' }; notify('New link ready. It works once, for 24 hours.'); await draw(); }
        catch (err) { notify(err.message); b.disabled = false; }
      }));
      host.querySelector('[data-wa]')?.addEventListener('click', () => whatsappTo(lastLink.phone, `Hello ${lastLink.name.split(' ')[0]}, you now have a Sembule Media login. Open this link on your phone, tap "Set up my login" and choose your own password: ${lastLink.link}`));
      host.querySelector('[data-copy]')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(lastLink.link); notify('Link copied.'); } catch { notify('Could not copy. Use WhatsApp instead.'); } });
      host.querySelectorAll('[data-active]').forEach(b => b.addEventListener('click', async () => {
        try { await call(client, { action: 'update', user_id: b.dataset.active, active: b.dataset.to === 'on' }); notify(b.dataset.to === 'on' ? 'Switched on.' : 'Switched off. They can no longer sign in.'); await draw(); } catch (err) { notify(err.message); }
      }));
      host.querySelectorAll('[data-eq]').forEach(c => c.addEventListener('change', async () => {
        try { await call(client, { action: 'update', user_id: c.dataset.eq, can_manage_equipment: c.checked }); notify('Saved.'); } catch (err) { notify(err.message); c.checked = !c.checked; }
      }));
    } catch (err) { host.innerHTML = `<div class="error-panel"><strong>Team access could not be loaded.</strong><p>${e(err.message)}</p><p class="muted">If this is the first time, ask for the staff-admin function to be deployed.</p></div>`; }
  };
  await draw();
}
