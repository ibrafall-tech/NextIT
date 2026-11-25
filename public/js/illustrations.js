// Illustrations maison : une scène de bureau et un dessin par type de machine. Les couleurs suivent la palette.
const A1 = 'var(--art-1)';
const A2 = 'var(--art-2)';
const A3 = 'var(--art-3)';
const A4 = 'var(--art-4)';

const screen = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${A3}"/><rect x="${x + 3}" y="${y + 3}" width="${w - 6}" height="${h - 7}" rx="2" fill="${A2}"/><path d="M${x + 3} ${y + h - 13}c${w * 0.2} -${h * 0.5} ${w * 0.45} ${h * 0.16} ${w - 6} -${h * 0.45}V${y + h - 4}H${x + 3}Z" fill="${A4}" opacity=".55"/>`;

const PICTURES = {
  portable: `${screen(26, 14, 68, 46)}<path d="M18 60h84l8 12a3 3 0 0 1-3 4H13a3 3 0 0 1-3-4Z" fill="${A3}"/><path d="M50 64h20l2 4H48Z" fill="${A4}"/>`,
  bureau: `${screen(14, 12, 70, 46)}<rect x="44" y="58" width="10" height="10" fill="${A3}"/><rect x="32" y="67" width="34" height="5" rx="2.5" fill="${A3}"/><rect x="88" y="16" width="20" height="56" rx="3" fill="${A3}"/><rect x="92" y="22" width="12" height="3" rx="1.5" fill="${A4}"/><rect x="92" y="29" width="12" height="3" rx="1.5" fill="${A2}"/><circle cx="98" cy="62" r="3" fill="${A4}"/>`,
  ecran: `${screen(20, 10, 80, 50)}<rect x="55" y="60" width="10" height="10" fill="${A3}"/><rect x="42" y="69" width="36" height="5" rx="2.5" fill="${A3}"/>`,
  imprimante: `<rect x="36" y="10" width="48" height="24" rx="2" fill="#fff" stroke="${A3}" stroke-width="2"/><path d="M44 18h32M44 25h22" stroke="${A1}" stroke-width="3" stroke-linecap="round"/><rect x="16" y="30" width="88" height="32" rx="6" fill="${A3}"/><circle cx="90" cy="41" r="3" fill="${A4}"/><rect x="34" y="52" width="52" height="22" rx="2" fill="#fff" stroke="${A3}" stroke-width="2"/><path d="M42 60h36M42 67h24" stroke="${A2}" stroke-width="3" stroke-linecap="round"/>`,
  scanner: `<path d="M14 52 96 18a4 4 0 0 1 5 3l2 8-84 35Z" fill="${A2}"/><rect x="14" y="52" width="92" height="20" rx="5" fill="${A3}"/><rect x="24" y="59" width="44" height="4" rx="2" fill="${A4}"/><circle cx="92" cy="61" r="3" fill="${A4}"/>`,
  serveur: `<rect x="32" y="6" width="56" height="70" rx="5" fill="${A3}"/>${[14, 30, 46].map((y) => `<rect x="38" y="${y}" width="44" height="12" rx="2" fill="${A2}"/><circle cx="44" cy="${y + 6}" r="2" fill="${A4}"/><circle cx="51" cy="${y + 6}" r="2" fill="#fff"/><rect x="60" y="${y + 4.5}" width="17" height="3" rx="1.5" fill="${A1}"/>`).join('')}<rect x="38" y="63" width="44" height="5" rx="2.5" fill="${A4}" opacity=".6"/>`,
  reseau: `<rect x="10" y="32" width="100" height="30" rx="5" fill="${A3}"/>${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<rect x="${18 + i * 9}" y="40" width="7" height="8" rx="1" fill="${i % 3 === 0 ? A4 : A2}"/>`).join('')}<circle cx="99" cy="44" r="3" fill="${A4}"/><path d="M40 24c11-11 29-11 40 0M49 28c6-6 16-6 22 0" fill="none" stroke="${A2}" stroke-width="3.5" stroke-linecap="round"/>`,
  onduleur: `<rect x="34" y="8" width="52" height="68" rx="6" fill="${A3}"/><rect x="42" y="16" width="36" height="20" rx="2" fill="${A2}"/><path d="M63 40 52 56h8l-3 13 12-18h-8Z" fill="${A4}"/>`,
  tablette: `<rect x="36" y="6" width="48" height="70" rx="7" fill="${A3}"/><rect x="41" y="12" width="38" height="54" rx="3" fill="${A2}"/><path d="M41 52c8-10 18 2 38-8v22H41Z" fill="${A4}" opacity=".55"/><circle cx="60" cy="71" r="2.2" fill="${A4}"/>`,
  autre: `<rect x="24" y="14" width="72" height="56" rx="10" fill="${A3}"/><rect x="36" y="26" width="48" height="32" rx="6" fill="${A2}"/><circle cx="60" cy="42" r="8" fill="${A4}"/>`,
};

const FAMILIES = [
  [/portable/i, 'portable'], [/tablette|tablet/i, 'tablette'], [/bureau/i, 'bureau'], [/[ée]cran/i, 'ecran'], [/imprimante/i, 'imprimante'], [/scanner/i, 'scanner'],
  [/serveur/i, 'serveur'], [/switch|routeur|pare-feu|wi-?fi/i, 'reseau'], [/onduleur/i, 'onduleur'],
];

export function device(type) {
  const key = FAMILIES.find(([re]) => re.test(type || ''))?.[1] || 'autre';
  return `<svg class="device" viewBox="0 0 120 82" aria-hidden="true">${PICTURES[key]}</svg>`;
}

/** Poste de travail complet : baie, écrans, plante. */
export function scene(cls = 'scene') {
  return `<svg class="${cls}" viewBox="0 0 470 130" aria-hidden="true">
    <path d="M34 130c-6-26 14-34 42-32 12-34 56-52 96-34 22-34 78-48 122-22 34-14 96-12 118 30 20 4 40 24 34 58Z" fill="${A1}" opacity=".6"/>
    <g fill="${A1}"><rect x="96" y="66" width="16" height="64"/><rect x="118" y="50" width="20" height="80"/><rect x="376" y="58" width="22" height="72"/><rect x="404" y="76" width="16" height="54"/></g>
    <path d="M60 128c0-14-3-22-10-30M60 128c1-16 6-26 16-32M60 128c0-20 0-30 1-42" fill="none" stroke="${A2}" stroke-width="3" stroke-linecap="round"/>
    <path d="M50 98c-10-2-14-8-14-16 9 0 15 6 14 16ZM76 96c0-9 6-15 15-16 0 9-6 15-15 16ZM61 86c-7-6-7-14-1-22 6 7 7 15 1 22Z" fill="${A2}"/>
    <path d="M46 112h28l-3 18H49Z" fill="${A3}"/>
    <g transform="translate(150 44)">${screen(0, 0, 118, 72)}<rect x="52" y="72" width="14" height="11" fill="${A3}"/><rect x="36" y="82" width="46" height="4" rx="2" fill="${A3}"/></g>
    <rect x="280" y="8" width="72" height="122" rx="5" fill="${A3}"/>
    ${[18, 42, 66, 90].map((y) => `<rect x="288" y="${y}" width="56" height="17" rx="2" fill="${A2}"/><circle cx="296" cy="${y + 8.5}" r="2.5" fill="${A4}"/><circle cx="304" cy="${y + 8.5}" r="2.5" fill="#fff"/><rect x="314" y="${y + 6.5}" width="23" height="4" rx="2" fill="${A1}"/>`).join('')}
    <g transform="translate(360 76)">${screen(0, 0, 76, 46)}<rect x="32" y="46" width="11" height="6" fill="${A3}"/></g>
    <rect x="20" y="128" width="432" height="3" rx="1.5" fill="${A3}"/>
  </svg>`;
}
