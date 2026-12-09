// What stands on a desk besides the laptop: something on the left, a drink and a plant on the right. Each
// desk picks its own from its session id, so the office looks lived in and a desk keeps its look.
// Drawn in the desk's 200 × 170 units; the desk top is at y 101.
import { BLOBS } from './crew'

/** A small stable number from a session id. */
function seed(id: string): number {
  let h = 2166136261
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return h >>> 0
}

const MUG = ['var(--accent)', BLOBS.blue.color, BLOBS.amber.color, '#5aa36f', 'var(--o-paper)']
const POT = ['var(--o-chair-dark)', '#c9805f', '#7d8fb8', '#d9c7a1']

export interface Deco {
  left: number
  drink: number
  mug: string
  plant: number
  pot: string
}

export function decoOf(id: string): Deco {
  const h = seed(id)
  return {
    left: h % 7,
    drink: (h >>> 3) % 4,
    mug: MUG[(h >>> 6) % MUG.length],
    plant: (h >>> 9) % 5,
    pot: POT[(h >>> 12) % POT.length]
  }
}

/** Steam over a hot drink while there is work, at `x`. */
function Steam({ x, y }: { x: number; y: number }) {
  return (
    <g className="o-only o-work">
      <path className="o-steam" d={`M${x - 2.5} ${y} q-2 -3 0 -6`} stroke="var(--muted)" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      <path className="o-steam" d={`M${x + 2.5} ${y} q2 -3 0 -6`} stroke="var(--muted)" strokeWidth="1.5" fill="none" strokeLinecap="round" />
    </g>
  )
}

function Left({ n }: { n: number }) {
  switch (n) {
    case 0: // A stack of books.
      return (
        <g>
          <rect x="24" y="94" width="34" height="7" rx="1.5" fill="#7d8fb8" />
          <rect x="27" y="88" width="29" height="6" rx="1.5" fill="#c9805f" />
          <rect x="25" y="82.5" width="31" height="5.5" rx="1.5" fill="#5aa36f" />
          <rect x="29" y="84.5" width="22" height="1.2" rx="0.6" fill="#fff" opacity="0.5" />
        </g>
      )
    case 1: // A desk lamp leaning over the desk.
      return (
        <g>
          <ellipse cx="34" cy="100" rx="10" ry="2.5" fill="var(--o-chair-dark)" />
          <path d="M34 99 L30 76 L50 66" stroke="var(--o-chair-dark)" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M46 62 l14 6 l-5 8 l-14 -6 z" fill={BLOBS.amber.color} />
          <ellipse cx="54" cy="75" rx="5" ry="2" fill={BLOBS.amber.color} opacity="0.35" />
        </g>
      )
    case 2: // A cup of pencils.
      return (
        <g>
          <path d="M34 72 l-3 -12 M39 71 l1 -14 M44 72 l5 -11" stroke="#c9805f" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M39 71 l1 -14" stroke={BLOBS.blue.color} strokeWidth="2.4" strokeLinecap="round" />
          <rect x="30" y="72" width="18" height="29" rx="3" fill="var(--o-laptop)" stroke="var(--o-laptop-edge)" />
        </g>
      )
    case 3: // A rubber duck.
      return (
        <g>
          <ellipse cx="40" cy="96" rx="11" ry="6.5" fill={BLOBS.amber.color} />
          <circle cx="46" cy="86" r="6" fill={BLOBS.amber.color} />
          <path d="M51 86 l5 1.5 l-5 1.5 z" fill="#e0703a" />
          <circle cx="47.5" cy="84.5" r="1.1" fill="#1b1c20" />
          <path d="M32 94 q5 -4 9 1" stroke="#d29c1f" strokeWidth="1.5" fill="none" />
        </g>
      )
    case 4: // A framed picture of the hat (LARP's icon).
      return (
        <g transform="rotate(-6 40 86)">
          <rect x="27" y="72" width="26" height="29" rx="2.5" fill="var(--o-laptop-edge)" />
          <rect x="30" y="75" width="20" height="23" rx="1.5" fill="#1d1e23" />
          <ellipse cx="40" cy="94.2" rx="8" ry="1.7" fill="#a95a3b" />
          <path d="M34.6 94 C36 88 37.6 82.4 40 79.2 C41.8 76.8 44.6 76.6 46.2 78.6 C44.2 77.9 42.8 78.7 42.3 80.2 C41.5 84 42.6 89 45.2 94 Z" fill="#e08a65" />
          <circle cx="38.7" cy="88.6" r="0.75" fill="#1b1c20" />
          <circle cx="41.5" cy="88.6" r="0.75" fill="#1b1c20" />
        </g>
      )
    case 5: // A little globe.
      return (
        <g>
          <rect x="33" y="97" width="14" height="4" rx="1.5" fill="var(--o-chair-dark)" />
          <rect x="39" y="91" width="2" height="7" fill="var(--o-chair-dark)" />
          <circle cx="40" cy="80" r="11" fill="#7d9fd8" />
          <path d="M33 74 q5 2 6 7 q-4 3 -2 8 M43 71 q-1 5 4 6 q3 3 1 7" fill="#5aa36f" />
          <path d="M28 76 a13 13 0 0 0 19 15" stroke="var(--o-chair-dark)" strokeWidth="1.6" fill="none" />
        </g>
      )
    default: // A note pad with a pen.
      return (
        <g>
          <rect x="24" y="96" width="30" height="5" rx="1" fill="var(--o-paper)" stroke="var(--o-desk-edge)" />
          <path d="M28 98.5 h16" stroke="var(--muted)" strokeWidth="0.9" />
          <path d="M33 95 l22 -4" stroke={BLOBS.blue.color} strokeWidth="2" strokeLinecap="round" />
        </g>
      )
  }
}

function Drink({ n, color }: { n: number; color: string }) {
  switch (n) {
    case 0: // A mug.
      return (
        <g>
          <path d="M155 91 a5 5 0 0 1 0 9" stroke={color} strokeWidth="2.2" fill="none" />
          <rect x="142" y="87" width="13" height="14" rx="2.5" fill={color} stroke="var(--o-desk-edge)" strokeWidth="0.6" />
          <Steam x={148.5} y={84} />
        </g>
      )
    case 1: // A glass of tea with the bag's tag hanging out.
      return (
        <g>
          <path d="M142 86 h12 l-1.5 15 h-9 z" fill="#c97b3a" opacity="0.8" />
          <path d="M142 86 h12 l-1.5 15 h-9 z" fill="none" stroke="var(--o-laptop-edge)" />
          <path d="M150 86 q2 3 4 5" stroke="var(--muted)" strokeWidth="0.8" fill="none" />
          <rect x="153" y="90" width="4" height="5" fill="#f5d36b" />
          <Steam x={148} y={83} />
        </g>
      )
    case 2: // A water bottle.
      return (
        <g>
          <rect x="143" y="78" width="11" height="23" rx="3" fill={color} opacity="0.85" />
          <rect x="145" y="74" width="7" height="5" rx="1.5" fill="var(--o-chair-dark)" />
          <rect x="143" y="86" width="11" height="4" fill="#fff" opacity="0.35" />
        </g>
      )
    default: // A short cup with a straw.
      return (
        <g>
          <path d="M149 86 l5 -9" stroke={BLOBS.clay.color} strokeWidth="1.6" strokeLinecap="round" />
          <path d="M141 86 h15 l-2 15 h-11 z" fill={color} stroke="var(--o-desk-edge)" strokeWidth="0.6" />
          <rect x="141" y="86" width="15" height="2.5" fill="#fff" opacity="0.4" />
        </g>
      )
  }
}

function Plant({ n, pot }: { n: number; pot: string }) {
  const base = <rect x="167" y="90" width="13" height="11" rx="2" fill={pot} />
  switch (n) {
    case 0: // A sprout with two leaves.
      return (
        <g>
          {base}
          <path d="M173.5 90 q-9 -6 -7 -15 q6 3 7 15 q1 -14 8 -17 q2 9 -8 17" fill="#5aa36f" />
        </g>
      )
    case 1: // A cactus.
      return (
        <g>
          {base}
          <rect x="170" y="72" width="7" height="19" rx="3.5" fill="#4f9a68" />
          <path d="M170.5 82 h-3 a2 2 0 0 1 -2 -2 v-4" stroke="#4f9a68" strokeWidth="3.2" fill="none" strokeLinecap="round" />
          <circle cx="173.5" cy="71" r="2" fill="#e5728c" />
        </g>
      )
    case 2: // A flower.
      return (
        <g>
          {base}
          <path d="M173.5 90 v-13" stroke="#4f9a68" strokeWidth="1.6" />
          <path d="M173.5 85 q4 -3 6 -1 q-3 3 -6 1" fill="#5aa36f" />
          {[0, 72, 144, 216, 288].map((a) => (
            <ellipse key={a} cx="173.5" cy="72.5" rx="2.4" ry="4" fill={BLOBS.clay.color} transform={`rotate(${a} 173.5 76.5)`} />
          ))}
          <circle cx="173.5" cy="76.5" r="2.2" fill={BLOBS.amber.color} />
        </g>
      )
    case 3: // A round bush.
      return (
        <g>
          {base}
          <circle cx="173.5" cy="82" r="8.5" fill="#5aa36f" />
          <circle cx="170" cy="79" r="3" fill="#7cc08f" opacity="0.6" />
        </g>
      )
    default: // A trailing plant spilling over the pot.
      return (
        <g>
          {base}
          <path d="M168 91 q-4 6 -2 13 M179 91 q4 5 3 12" stroke="#4f9a68" strokeWidth="1.5" fill="none" />
          <circle cx="166.5" cy="99" r="2.2" fill="#5aa36f" />
          <circle cx="166" cy="104" r="2" fill="#5aa36f" />
          <circle cx="182" cy="97" r="2.2" fill="#5aa36f" />
          <circle cx="182.5" cy="102" r="2" fill="#5aa36f" />
          <ellipse cx="173.5" cy="88" rx="8" ry="4.5" fill="#5aa36f" />
        </g>
      )
  }
}

/** The things on one desk, behind the laptop's edge. */
export function DeskDeco({ id }: { id: string }) {
  const d = decoOf(id)
  return (
    <g>
      <Left n={d.left} />
      <Drink n={d.drink} color={d.mug} />
      <Plant n={d.plant} pot={d.pot} />
    </g>
  )
}
