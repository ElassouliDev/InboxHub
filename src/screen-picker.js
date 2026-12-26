// The screen-share picker (screen-share.js opens it). Lists the screens and
// windows as radio buttons, so the arrow keys move through them.
const $ = (id) => document.getElementById(id);
const form = $('form');
const chosen = () => form.querySelector('input[name="source"]:checked');

function card(source) {
  const label = document.createElement('label');
  label.className = 'source';
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'source';
  radio.value = source.id;
  radio.dataset.kind = source.kind;
  const picture = document.createElement('span');
  picture.className = 'picture';
  const image = source.picture || source.icon;
  if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = '';
    if (!source.picture) img.className = 'small';
    picture.append(img);
  }
  const name = document.createElement('span');
  name.className = 'name';
  if (source.icon) {
    const icon = document.createElement('img');
    icon.src = source.icon;
    icon.alt = '';
    name.append(icon);
  }
  // A window's title is written by whatever app or site it shows.
  const text = document.createElement('span');
  text.textContent = source.name;
  text.dir = 'auto';
  name.append(text);
  label.title = source.name;
  label.append(radio, picture, name);
  label.ondblclick = () => share();
  return label;
}

function update() {
  const pick = chosen();
  const screen = Boolean(pick) && pick.dataset.kind === 'screen';
  $('share').disabled = !pick;
  $('sound-on').disabled = !screen;
  if (!screen) $('sound-on').checked = false;
  $('sound-hint').hidden = screen;
}

function share() {
  const pick = chosen();
  if (pick) window.picker.share({ id: pick.value, sound: $('sound-on').checked });
}

window.picker.onShow(({ who, loading = false, problem = '', sources = [], sound = false }) => {
  trRich($('who'), trKey('<b>{who}</b> wants to see your screen.'), { who: who.name });
  $('site').textContent = who.site ? tr('The request comes from {site}.', { site: who.site }) : '';
  $('site').hidden = !who.site;
  $('loading').hidden = !loading;
  $('choose').hidden = Boolean(problem);
  for (const id of ['mac-permission', 'nothing']) $(id).hidden = problem !== id;
  for (const [id, kind] of [['screens', 'screen'], ['windows', 'window']]) {
    const cards = sources.filter((s) => s.kind === kind).map(card);
    $(id).hidden = !cards.length;
    $(id).querySelector('.grid').replaceChildren(...cards);
  }
  $('sound').hidden = !sound || Boolean(problem);
  $('share').hidden = Boolean(problem);
  update();
  // Nothing is chosen yet: sharing the wrong thing is worse than one more click.
  const first = problem === 'mac-permission' ? $('settings') : form.querySelector('input[name="source"]');
  (first || $('cancel')).focus();
});

form.addEventListener('change', update);
form.addEventListener('submit', (e) => {
  e.preventDefault();
  share();
});
$('cancel').onclick = () => window.picker.cancel();
$('settings').onclick = () => window.picker.openSettings();
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.picker.cancel(); });
