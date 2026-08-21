/**
 * Content script.
 *
 * Runs inside the shopping page, so it is deliberately minimal: it holds no
 * credentials, knows nothing about marketplaces or the API, and does not import
 * anything. It reports its URL, renders whatever the service worker sends back,
 * and gets out of the way.
 *
 * The widget lives in a closed shadow root. A marketplace's own stylesheet is
 * aggressive and global; without shadow encapsulation the widget would inherit
 * the page's fonts, resets and `!important` rules and look broken on every
 * other site.
 */

interface MoneyLike { readonly display: string; readonly minor: number }
interface OfferLike {
  readonly marketplaceName: string; readonly title: string; readonly inStock: boolean;
  readonly imageUrl?: string;
}
interface MatchLike {
  readonly offer: OfferLike; readonly verdict: string; readonly landedPrice: MoneyLike;
  readonly cheaper: boolean; readonly buyUrl: string;
}
interface ComparisonLike {
  readonly source: OfferLike;
  readonly matches: readonly MatchLike[];
  readonly best?: MatchLike;
  readonly savings: MoneyLike;
  readonly savingsPercent: number;
  readonly disclosure: string;
}
type Reply =
  | { kind: 'not_supported' }
  | { kind: 'loading' }
  | { kind: 'comparison'; comparison: ComparisonLike }
  | { kind: 'failed'; message: string };

const HOST_ID = 'buy-smart-widget-host';
const STYLES = `
:host { all: initial; }
.panel {
  position: fixed; right: 18px; bottom: 18px; z-index: 2147483000;
  width: 330px; max-width: calc(100vw - 36px);
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: #12172b; background: #fff;
  border: 1px solid #e3e6ef; border-radius: 14px;
  box-shadow: 0 12px 40px -12px rgb(17 23 43 / 34%), 0 2px 6px rgb(17 23 43 / 10%);
  overflow: hidden;
}
@media (prefers-color-scheme: dark) {
  .panel { color: #eef1f8; background: #141b2d; border-color: #263149; }
  .row { border-color: #263149 !important; }
  .sub { color: #a3abc4 !important; }
  .foot { color: #7b839c !important; border-color: #263149 !important; }
}
.head { display: flex; align-items: center; gap: 8px; padding: 11px 13px; border-bottom: 1px solid #e3e6ef; }
.mark { font-weight: 700; font-size: 13px; letter-spacing: -0.01em; }
.mark i { color: #2f5bd7; font-style: normal; }
.x { margin-left: auto; border: 0; background: transparent; cursor: pointer; font-size: 17px; line-height: 1;
     color: #868da8; padding: 2px 4px; border-radius: 4px; }
.x:hover { background: rgb(134 141 168 / 16%); }
.hero { padding: 13px; }
.big { font-size: 19px; font-weight: 750; color: #0f7a4a; letter-spacing: -0.02em; }
.sub { font-size: 12.5px; color: #5a6280; margin-top: 3px; }
.rows { max-height: 214px; overflow-y: auto; }
.row { display: flex; align-items: center; gap: 9px; padding: 9px 13px; border-top: 1px solid #e3e6ef; }
.row-main { flex: 1; min-width: 0; }
.shop { font-size: 13px; font-weight: 650; }
.tt { font-size: 11.5px; color: #868da8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.price { font-size: 14px; font-weight: 700; text-align: right; white-space: nowrap; }
.tag { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
       border-radius: 999px; padding: 2px 6px; margin-left: 5px; }
.tag.v { background: #fdf1dd; color: #96590a; }
.tag.o { background: #fdeceb; color: #b3261e; }
.cta { display: block; margin: 11px 13px; padding: 10px; text-align: center; font-size: 13.5px;
       font-weight: 650; text-decoration: none; color: #fff; background: #2f5bd7; border-radius: 9px; }
.cta:hover { background: #2749ad; }
.foot { padding: 9px 13px; font-size: 10.5px; color: #868da8; border-top: 1px solid #e3e6ef; }
.spin { padding: 18px 13px; font-size: 13px; color: #5a6280; text-align: center; }
`;

let shadow: ShadowRoot | null = null;

function mount(): ShadowRoot {
  if (shadow) return shadow;
  const host = document.createElement('div');
  host.id = HOST_ID;
  // `closed` so the host page cannot reach in and restyle or read the widget.
  shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLES;
  shadow.append(style);
  document.documentElement.append(host);
  return shadow;
}

function unmount(): void {
  document.getElementById(HOST_ID)?.remove();
  shadow = null;
}

function el(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function render(comparison: ComparisonLike): void {
  const root = mount();
  root.querySelector('.panel')?.remove();

  const panel = el('div', 'panel');

  const head = el('div', 'head');
  const mark = el('div', 'mark');
  mark.append(document.createTextNode('Buy'));
  const i = el('i', undefined, 'Smart');
  mark.append(i);
  head.append(mark);
  const close = el('button', 'x', '×') as HTMLButtonElement;
  close.setAttribute('aria-label', 'Dismiss');
  close.addEventListener('click', () => {
    chrome.runtime.sendMessage({ kind: 'dismissed', url: location.href });
    unmount();
  });
  head.append(close);
  panel.append(head);

  const hero = el('div', 'hero');
  if (comparison.best && comparison.savings.minor > 0) {
    hero.append(el('div', 'big', `Save ${comparison.savings.display}`));
    hero.append(el('div', 'sub',
      `${comparison.best.offer.marketplaceName} has the same product for ${comparison.best.landedPrice.display} delivered — ${comparison.savingsPercent}% less.`));
  } else if (comparison.matches.length > 0) {
    const big = el('div', 'big', 'Best price already');
    big.style.color = 'inherit';
    hero.append(big);
    hero.append(el('div', 'sub', 'We checked the other shops that stock this. None of them beat it once delivery is counted.'));
  } else {
    const big = el('div', 'big', 'No match found');
    big.style.color = 'inherit';
    hero.append(big);
    hero.append(el('div', 'sub', 'We could not find this exact product anywhere else we cover.'));
  }
  panel.append(hero);

  if (comparison.matches.length > 0) {
    const rows = el('div', 'rows');
    for (const match of comparison.matches.slice(0, 6)) {
      const row = el('div', 'row');
      const main = el('div', 'row-main');
      const shop = el('div', 'shop', match.offer.marketplaceName);
      if (match.verdict === 'variant') shop.append(el('span', 'tag v', 'variant'));
      if (!match.offer.inStock) shop.append(el('span', 'tag o', 'out of stock'));
      main.append(shop);
      main.append(el('div', 'tt', match.offer.title));
      row.append(main);
      row.append(el('div', 'price', match.landedPrice.display));
      rows.append(row);
    }
    panel.append(rows);
  }

  if (comparison.best && comparison.savings.minor > 0) {
    const cta = el('a', 'cta', `Buy at ${comparison.best.offer.marketplaceName}`) as HTMLAnchorElement;
    cta.href = comparison.best.buyUrl;
    cta.target = '_blank';
    cta.rel = 'noopener noreferrer nofollow sponsored';
    panel.append(cta);
  }

  panel.append(el('div', 'foot', comparison.disclosure));
  root.append(panel);
}

function renderLoading(): void {
  const root = mount();
  root.querySelector('.panel')?.remove();
  const panel = el('div', 'panel');
  panel.append(el('div', 'spin', 'Buy Smart is checking other shops…'));
  root.append(panel);
}

function ask(kind: 'page_loaded' | 'request_comparison'): void {
  chrome.runtime.sendMessage({ kind, url: location.href }, (reply?: Reply) => {
    // A missing reply means the worker was asleep or the page is not supported.
    if (!reply || reply.kind === 'not_supported') {
      unmount();
      return;
    }
    if (reply.kind === 'loading') { renderLoading(); return; }
    if (reply.kind === 'failed') { unmount(); return; }
    render(reply.comparison);
  });
}

renderLoading();
ask('page_loaded');

/**
 * Marketplaces are single-page apps: clicking another product swaps the URL
 * without a navigation, so a widget mounted on load would go on showing a
 * comparison for a product the shopper has left.
 */
let lastUrl = location.href;
setInterval(() => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    unmount();
    renderLoading();
    ask('page_loaded');
  }
}, 1200);
