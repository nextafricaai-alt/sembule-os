// Equipment categories, what goes in each, and what each kind of job needs.
import { e } from './records.js';

export const CATS = ['Cameras', 'Lenses', 'Livestream (switchers, encoders, PCs)', 'Internet (5G routers, SIMs)', 'Sound and microphones', 'Lighting and stands', 'Power (UPS, extensions, generator)', 'Cables and connectors (HDMI, SDI, XLR)', '65-inch TVs and display', 'Storage (drives, cards)', 'Cases and transport', 'Other'];
export const CAT_ICON = { 'Cameras': '🎥', 'Lenses': '🔭', 'Livestream (switchers, encoders, PCs)': '🎛️', 'Internet (5G routers, SIMs)': '📶', 'Sound and microphones': '🎙️', 'Lighting and stands': '💡', 'Power (UPS, extensions, generator)': '🔌', 'Cables and connectors (HDMI, SDI, XLR)': '🧵', '65-inch TVs and display': '📺', 'Storage (drives, cards)': '💾', 'Cases and transport': '🧳', 'Other': '•' };
export const CAT_HINT = { 'Power (UPS, extensions, generator)': 'Extension cables, power strips, UPS, generator, adapters', 'Cables and connectors (HDMI, SDI, XLR)': 'HDMI, SDI, XLR, USB-C, network cables, adapters', 'Livestream (switchers, encoders, PCs)': 'Switcher, encoder, streaming PC, capture cards', 'Internet (5G routers, SIMs)': '5G routers, MTN and Airtel SIMs, backup line', 'Sound and microphones': 'Mixer, wireless mics, lapels, speakers, headphones', 'Storage (drives, cards)': 'Memory cards, SSDs, backup drives' };
const short = c => c.split(' (')[0];

// What each kind of job needs (service ids from the booking form).
const POWER = 'Power (UPS, extensions, generator)', CABLES = 'Cables and connectors (HDMI, SDI, XLR)';
export const NEEDS = {
  livestream: ['Cameras', 'Livestream (switchers, encoders, PCs)', 'Internet (5G routers, SIMs)', 'Sound and microphones', POWER, CABLES, 'Storage (drives, cards)'],
  sound: ['Sound and microphones', POWER, CABLES], dj: ['Sound and microphones', 'Lighting and stands', POWER, CABLES],
  screens: ['65-inch TVs and display', POWER, CABLES], led: ['65-inch TVs and display', POWER, CABLES],
  wedding: ['Cameras', 'Lenses', 'Lighting and stands', 'Sound and microphones', 'Storage (drives, cards)', POWER],
  introduction: ['Cameras', 'Lenses', 'Lighting and stands', 'Sound and microphones', 'Storage (drives, cards)', POWER],
  photo: ['Cameras', 'Lenses', 'Lighting and stands', 'Storage (drives, cards)'], video: ['Cameras', 'Lenses', 'Sound and microphones', 'Storage (drives, cards)', POWER],
  music_video: ['Cameras', 'Lenses', 'Lighting and stands', 'Storage (drives, cards)', POWER], documentary: ['Cameras', 'Lenses', 'Sound and microphones', 'Lighting and stands', 'Storage (drives, cards)']
};
export const needsFor = services => [...new Set((services || []).flatMap(s => NEEDS[s] || []))];

// Checklist of needed categories against what is picked.
export function needsHTML(services, pickedItems) {
  const need = needsFor(services); if (!need.length) return '';
  const have = new Set(pickedItems.map(i => i.category));
  const miss = need.filter(c => !have.has(c));
  return `<div class="alert ${miss.length ? 'amber' : 'plain'} gear-needs"><b>This job needs</b>${need.map(c => `<span class="need ${have.has(c) ? 'ok' : 'no'}">${have.has(c) ? '✓' : '✗'} ${CAT_ICON[c] || ''} ${e(short(c))}</span>`).join(' ')}${miss.length ? `<small>Still missing: ${miss.map(c => e(short(c))).join(', ')}.${miss.includes(POWER) ? ' Power means extension cables, power strips, UPS and generator.' : ''}</small>` : ''}</div>`;
}

// Item checkboxes grouped by category. extra(i) adds busy labels.
export function groupedItems(items, name, extra = () => '', services = [], off = () => false) {
  const need = new Set(needsFor(services));
  const cats = [...CATS, ...new Set(items.map(i => i.category).filter(c => !CATS.includes(c)))];
  return cats.map(c => { const list = items.filter(i => (i.category || 'Other') === c); if (!list.length) return '';
    return `<details class="gear-cat" ${need.has(c) ? 'open' : ''}><summary>${CAT_ICON[c] || '•'} ${e(short(c))} <small>${list.length}${need.has(c) ? ' · needed' : ''}</small>${CAT_HINT[c] ? `<em>${e(CAT_HINT[c])}</em>` : ''}</summary><div class="skill-grid">${list.map(i => `<label class="skill"><input type="checkbox" name="${name}" value="${i.id}" data-cat="${e(c)}"${off(i) ? ' disabled' : ''}><span>${e(i.name)}${extra(i)}</span></label>`).join('')}</div></details>`; }).join('');
}
