// Team skills: the catalogue (built from what Sembule sells and the kit it owns), levels, and role matching.
export const LEVELS = [['learning', 'Learning'], ['solid', 'Solid'], ['lead', 'Lead']];
export const DEFAULT_SKILLS = [
  ['Camera and photo', ['Camera operator', 'Lead shooter / camera director', 'Gimbal and handheld', 'Photographer (events)', 'Wedding and introduction photographer', 'Drone pilot', 'Lighting technician (stage and event)', 'Studio lighting']],
  ['Livestream and broadcast', ['Live switcher / director', 'Stream engineer (encoder, OBS)', 'Internet and bonding (5G, backup lines)', 'Graphics and titles operator', 'Zoom and hybrid link-in', 'Multi-platform streaming']],
  ['Sound and music', ['Sound engineer', 'Live band mixing', 'DJ', 'PA system setup', 'Wireless mics and monitors', 'Podcast and studio audio']],
  ['Screens and visuals', ['LED wall technician', 'Screen / playback operator', 'Projection', 'Slides and presentation operator']],
  ['Power, rigging and cabling', ['Electrician / power', 'Generator operator', 'Staging and rigging', 'Cabling (SDI, HDMI, XLR)']],
  ['Post-production', ['Video editor', 'Colour grading', 'Motion graphics', 'Sound design and mixing', 'Photo retouching', 'Album design']],
  ['Production and leadership', ['Producer / project lead', 'Film and music video director', 'Scriptwriter', 'Client liaison', 'Crew coordination and call sheets', 'Kit manager', 'Stage / set manager']],
  ['Support', ['Runner / assistant', 'Driver', 'Upcountry travel ready', 'Partner company']]
];
// Old names (before v1.29) mapped to the new ones.
export const LEGACY = { 'Camera': 'Camera operator', 'Switcher / director': 'Live switcher / director', 'Sound': 'Sound engineer', 'Electrician': 'Electrician / power', 'Photography': 'Photographer (events)', 'Editing': 'Video editor', 'Graphics': 'Graphics and titles operator', 'Screens / playback': 'Screen / playback operator' };
// Which skills suit each role on a job. A person with any of these is flagged for that role.
export const ROLE_SKILLS = {
  'Camera operator': ['Camera operator', 'Lead shooter / camera director', 'Gimbal and handheld'],
  'Switcher / director': ['Live switcher / director'],
  'Sound engineer': ['Sound engineer', 'Live band mixing'],
  'Sound assistant': ['Sound engineer', 'PA system setup', 'Wireless mics and monitors'],
  'Electrician': ['Electrician / power', 'Generator operator'],
  'Lighting technician': ['Lighting technician (stage and event)', 'Studio lighting'],
  'LED wall technician': ['LED wall technician'],
  'Drone pilot': ['Drone pilot'],
  'Stream engineer': ['Stream engineer (encoder, OBS)', 'Internet and bonding (5G, backup lines)', 'Multi-platform streaming'],
  'DJ': ['DJ'],
  'Photographer': ['Photographer (events)', 'Wedding and introduction photographer'],
  'Screen / playback': ['Screen / playback operator', 'LED wall technician', 'Projection', 'Slides and presentation operator'],
  'Graphics operator': ['Graphics and titles operator', 'Motion graphics'],
  'Editor': ['Video editor', 'Colour grading', 'Motion graphics'],
  'Stage / set manager': ['Stage / set manager', 'Staging and rigging'],
  'Assistant / runner': ['Runner / assistant'],
  'Driver': ['Driver']
};
// Loads the catalogue from the database; falls back to the built-in list if the table is not there yet.
export async function loadSkills(client) {
  try {
    const { data, error } = await client.from('skills').select('name,department,sort,active').eq('active', true).order('sort').order('name');
    if (!error && data && data.length) { const order = []; const map = {}; data.forEach(s => { if (!map[s.department]) { map[s.department] = []; order.push(s.department); } map[s.department].push(s.name); }); return order.map(d => [d, map[d]]); }
  } catch (_) { /* fall through */ }
  return DEFAULT_SKILLS;
}
export const levelOf = (c, skill) => (c.skill_levels || {})[skill] || 'solid';
const rank = { lead: 3, solid: 2, learning: 1 };
// Best level this person has for a role, or 0 if none of the role's skills.
export function fitFor(c, role) {
  const need = ROLE_SKILLS[role]; if (!need) return 0;
  return Math.max(0, ...need.filter(s => (c.skills || []).includes(s)).map(s => rank[levelOf(c, s)]));
}
const labelOf = n => ({ 3: 'Lead', 2: 'Solid', 1: 'Learning' }[n]);
// Options for a person dropdown, best fit for the role first and flagged.
export function crewOptionsFor(people, role, isPartner) {
  const rows = people.map(c => ({ c, f: fitFor(c, role) })).sort((a, b) => b.f - a.f || a.c.name.localeCompare(b.c.name));
  return [['', 'Choose…']].concat(rows.map(({ c, f }) => [c.id, (f ? '★ ' : '') + c.name + (isPartner && isPartner(c) ? ' (partner company)' : '') + (f ? ' · ' + labelOf(f) : '')]));
}
