// One desk drawn in SVG, in a 200 × 170 box: the chair behind, the blob, the desk in front, the hands on the
// keyboard. Every pose's parts are drawn once and shown by CSS (office.css) from the desk's data-pose, so a
// pose change never touches this markup. The blobs are the crew's (crew.ts), sitting upright.
import { useId } from 'react'
import type { Session } from '../../../../shared/protocol'
import { BLOBS, INK, type BlobKind } from './crew'
import { DeskDeco } from './deco'
import type { Walker } from './walker'

/** A lead is the big clay blob of the icon, a helper the small blue one, everyone else the amber one. */
export function kindOf(s: Session, leads: boolean): BlobKind {
  if (leads) return 'clay'
  return s.parent ? 'blue' : 'amber'
}

/** Where each blob sits at its desk, in desk units. Its lower part is behind the desk top (y 102). */
const SEAT: Record<BlobKind, { cy: number; rx: number }> = {
  clay: { cy: 73, rx: 38 },
  amber: { cy: 73, rx: 33 },
  blue: { cy: 75, rx: 28 }
}

interface Shape {
  color: string
  cx: number
  cy: number
  rx: number
  ry: number
  eyes: { cx: number; cy: number; rx: number; ry: number; glint: { cx: number; cy: number; r: number } }[]
  mouth: string
}

/** The icon's blob scaled to its seat: body, eyes and glints keep their proportions. */
function shape(kind: BlobKind): Shape {
  const b = BLOBS[kind]
  const seat = SEAT[kind]
  const k = seat.rx / b.body.rx
  const x = (v: number): number => 100 + (v - b.body.cx) * k
  const y = (v: number): number => seat.cy + (v - b.body.cy) * k
  const eyes = b.eyes.map((e, i) => ({
    cx: x(e.cx),
    cy: y(e.cy),
    rx: e.rx * k,
    ry: e.ry * k,
    glint: { cx: x(b.glints[i].cx), cy: y(b.glints[i].cy), r: b.glints[i].rx * k }
  }))
  const my = eyes[0].cy + eyes[0].ry + 6 * (seat.rx / 38)
  const w = 7 * (seat.rx / 38)
  return {
    color: b.color,
    cx: 100,
    cy: seat.cy,
    rx: seat.rx,
    ry: b.body.ry * k,
    eyes,
    mouth: `M${100 - w} ${my} q${w} ${w * 0.85} ${2 * w} 0`
  }
}

const SHAPES: Record<BlobKind, Shape> = { clay: shape('clay'), amber: shape('amber'), blue: shape('blue') }

export function BlobFigure({ kind, walker, id }: { kind: BlobKind; walker: Walker; id: string }) {
  const b = SHAPES[kind]
  const top = b.cy - b.ry
  const stroke = Math.max(5, b.rx * 0.2)
  const uid = useId().replace(/:/g, '')
  return (
    <span className="o-scene" aria-hidden>
      {/* Behind: shadow and chair. */}
      <svg viewBox="0 0 200 170">
        <g className="o-furniture">
          <ellipse cx="100" cy="158" rx="90" ry="8" fill="var(--o-shadow)" />
          <g className="o-chair">
            <rect x="60" y="30" width="80" height="80" rx="20" fill="var(--o-chair)" />
            <rect x="68" y="38" width="64" height="40" rx="14" fill="var(--o-chair-dark)" opacity="0.5" />
          </g>
        </g>
      </svg>

      {/* The blob and the bubbles over its head. It is the part that walks. */}
      <span
        // A desk on its way out still holds its blob a moment; it must not drop the new desk's.
        ref={(el) => {
          if (!el) return
          walker.blob(id, el)
          return () => walker.unblob(id, el)
        }}
        className="o-blob"
      >
        <svg viewBox="50 0 100 130">
          <g className="o-mover">
            <g className="o-breathe">
              <g className="o-bob">
                {/* Raised arm: needs you, or asks its lead. */}
                <g className="o-only o-hand-up">
                  <g className="o-arm">
                    <path d={`M${b.cx + b.rx * 0.72} ${b.cy - 2} Q${b.cx + b.rx + 8} ${b.cy - 10} ${b.cx + b.rx + 10} ${top - 2}`} stroke={b.color} strokeWidth={stroke} strokeLinecap="round" fill="none" />
                    <circle cx={b.cx + b.rx + 10} cy={top - 4} r={stroke * 0.85} fill={b.color} />
                  </g>
                </g>
                <ellipse className="o-body-shape" cx={b.cx} cy={b.cy} rx={b.rx} ry={b.ry} fill={b.color} />
                {/* The laptop's light on the lower face, from below, inside the body's outline. */}
                <defs>
                  <clipPath id={`${uid}-body`}>
                    <ellipse cx={b.cx} cy={b.cy} rx={b.rx} ry={b.ry} />
                  </clipPath>
                  {/* Brightest at the lid's top edge (y 79), fading up over the face. */}
                  <radialGradient id={`${uid}-light`} gradientUnits="userSpaceOnUse" cx="100" cy="80" r="24" fx="100" fy="82">
                    <stop offset="0%" style={{ stopColor: 'var(--o-light)', stopOpacity: 0.7 }} />
                    <stop offset="50%" style={{ stopColor: 'var(--o-light)', stopOpacity: 0.25 }} />
                    <stop offset="100%" style={{ stopColor: 'var(--o-light)', stopOpacity: 0 }} />
                  </radialGradient>
                </defs>
                <rect className="o-light" x="70" y="52" width="60" height="30" fill={`url(#${uid}-light)`} clipPath={`url(#${uid}-body)`} />
                <g className="o-gaze">
                  {b.eyes.map((e, i) => (
                    <g key={i} className="o-eye">
                      <ellipse cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} fill={INK} />
                      <circle cx={e.glint.cx} cy={e.glint.cy} r={e.glint.r} fill="#fff" />
                    </g>
                  ))}
                </g>
                {/* A small smile. */}
                <path className="o-mouth" d={b.mouth} stroke={INK} strokeWidth={Math.max(2, b.rx / 14)} strokeLinecap="round" fill="none" />
                {/* Reading: a sheet held up at its side, so the pose reads from across the room. */}
                <g className="o-only o-paper">
                  <g transform={`rotate(-12 ${b.cx - b.rx} ${b.cy - 8})`}>
                    <rect x={b.cx - b.rx - 16} y={b.cy - 30} width="28" height="36" rx="2.5" fill="var(--o-paper)" stroke="var(--o-paper-edge)" strokeWidth="1.2" />
                    {[-23, -17, -11, -5].map((dy, i) => (
                      <path key={dy} d={`M${b.cx - b.rx - 11} ${b.cy + dy} h${i === 3 ? 10 : 18}`} stroke="var(--o-ink-line)" strokeWidth="2" strokeLinecap="round" />
                    ))}
                  </g>
                  <ellipse cx={b.cx - b.rx + 4} cy={b.cy + 2} rx="6" ry="4.5" fill={b.color} />
                </g>
              </g>
            </g>
            <g className="o-over">
              <g className="o-only o-think">
                <circle cx={b.cx + b.rx * 0.7} cy={top - 2} r="2.6" fill="var(--o-bubble)" stroke="var(--o-bubble-edge)" />
                <circle cx={b.cx + b.rx * 0.9} cy={top - 10} r="4" fill="var(--o-bubble)" stroke="var(--o-bubble-edge)" />
                <ellipse cx={b.cx + b.rx + 8} cy={top - 24} rx="17" ry="11" fill="var(--o-bubble)" stroke="var(--o-bubble-edge)" />
                <g>
                  {[-6, 0, 6].map((dx) => (
                    <circle key={dx} className="o-dot" cx={b.cx + b.rx + 8 + dx} cy={top - 24} r="1.9" fill="var(--text-2)" />
                  ))}
                </g>
              </g>
              {/* Running a command: its terminal over the shoulder, cursor blinking. */}
              <g className="o-only o-term">
                <rect x={b.cx + b.rx - 9} y={top - 36} width="36" height="24" rx="5" fill="var(--o-screen)" stroke="var(--o-bubble-edge)" />
                <path d={`M${b.cx + b.rx - 3} ${top - 29} l5 4.5 l-5 4.5`} stroke="var(--o-green)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                <rect className="o-cursor" x={b.cx + b.rx + 5} y={top - 21.5} width="8" height="2.6" rx="1" fill="var(--o-green)" />
              </g>
              {/* On the web: a globe over the shoulder. */}
              <g className="o-only o-net">
                <circle cx={b.cx + b.rx + 8} cy={top - 22} r="12" fill={BLOBS.blue.color} stroke="var(--o-bubble-edge)" />
                <ellipse className="o-globe" cx={b.cx + b.rx + 8} cy={top - 22} rx="5" ry="12" fill="none" stroke="#fff" strokeWidth="1.3" opacity="0.85" />
                <path d={`M${b.cx + b.rx - 4} ${top - 22} h24 M${b.cx + b.rx - 2} ${top - 28} h20 M${b.cx + b.rx - 2} ${top - 16} h20`} stroke="#fff" strokeWidth="1" opacity="0.6" />
              </g>
              {/* Its turn is done: awake, with a tick for the user. */}
              <g className="o-only o-turn">
                <path d={`M${b.cx + b.rx - 8} ${top - 36} h30 a6 6 0 0 1 6 6 v10 a6 6 0 0 1 -6 6 h-20 l-8 6 l1.5 -6 h-3.5 a6 6 0 0 1 -6 -6 v-10 a6 6 0 0 1 6 -6 z`} fill="var(--o-bubble)" stroke="var(--o-bubble-edge)" />
                <path d={`M${b.cx + b.rx + 1} ${top - 25} l5 5 l9 -10`} stroke="var(--o-tick)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
              </g>
              <g className="o-only o-sleepy" fill="var(--muted)" fontWeight="700" fontFamily="var(--font-sans)">
                <text className="o-z" x={b.cx + b.rx * 0.6} y={top + 2} fontSize="9">z</text>
                <text className="o-z" x={b.cx + b.rx * 0.85} y={top - 8} fontSize="11">z</text>
                <text className="o-z" x={b.cx + b.rx * 1.1} y={top - 19} fontSize="13">z</text>
              </g>
              <g className="o-only o-alert">
                <circle className="o-ping" cx={b.cx - b.rx * 0.55} cy={top - 12} r="9" fill="var(--o-yellow)" />
                <circle cx={b.cx - b.rx * 0.55} cy={top - 12} r="9" fill="var(--o-yellow)" />
                <text x={b.cx - b.rx * 0.55} y={top - 7.5} fontSize="13" fontWeight="800" textAnchor="middle" fill={INK} fontFamily="var(--font-sans)">!</text>
              </g>
              <g className="o-only o-asking">
                <circle cx={b.cx - b.rx * 0.55} cy={top - 12} r="9" fill="var(--blue)" />
                <text x={b.cx - b.rx * 0.55} y={top - 7.5} fontSize="12" fontWeight="800" textAnchor="middle" fill="#fff" fontFamily="var(--font-sans)">?</text>
              </g>
            </g>
            {/* At a helper's desk: a speech bubble towards the helper (on its left). */}
            <g className="o-only o-talk">
              <path d={`M${b.cx - b.rx - 34} ${top - 30} h30 a6 6 0 0 1 6 6 v10 a6 6 0 0 1 -6 6 h-18 l-7 6 l1 -6 h-6 a6 6 0 0 1 -6 -6 v-10 a6 6 0 0 1 6 -6 z`} fill="var(--o-bubble)" stroke="var(--o-bubble-edge)" />
              {[-9, -1, 7].map((dx) => (
                <circle key={dx} className="o-dot" cx={b.cx - b.rx - 15 + dx} cy={top - 19} r="1.9" fill="var(--text-2)" />
              ))}
            </g>
          </g>
        </svg>
      </span>

      {/* Hands at the keyboard, behind the lid: they peek out at its sides. They stay when the blob walks off. */}
      <svg viewBox="0 0 200 170" className="o-hands">
        <g className="o-only o-type">
          <ellipse className="o-key-l" cx="67" cy="98" rx="6" ry="4.2" fill={b.color} />
          <ellipse className="o-key-r" cx="133" cy="98" rx="6" ry="4.2" fill={b.color} />
          {/* Key taps over each hand: typing, even in a still picture. */}
          {[-1, 1].map((side) => {
            const x = 100 + side * 33
            return (
              <g key={side} className="o-taps" stroke="var(--o-ink-line)" strokeWidth="2.2" strokeLinecap="round">
                <path d={`M${x + side * 7} ${92} l${side * 5} -3`} />
                <path d={`M${x + side * 4} ${88} l${side * 3} -5`} />
                <path d={`M${x - side * 1} ${87} v-6`} />
              </g>
            )
          })}
        </g>
        {/* Reading, running a command, on the web or thinking: hands rest beside the laptop. Reading scrolls now and then. */}
        <g className="o-only o-rest">
          <ellipse cx="66" cy="99" rx="6" ry="4" fill={b.color} />
          <ellipse className="o-scroll" cx="134" cy="99" rx="6" ry="4" fill={b.color} />
        </g>
      </svg>

      {/* In front: the desk, the laptop the blob works on (seen from behind), and what else stands there. */}
      <svg viewBox="0 0 200 170" className="o-front">
        <g className="o-furniture">
          <rect x="18" y="108" width="9" height="47" rx="2.5" fill="var(--o-desk-front)" />
          <rect x="173" y="108" width="9" height="47" rx="2.5" fill="var(--o-desk-front)" />
          <rect x="27" y="110" width="146" height="24" fill="var(--o-desk-front)" />
          <rect x="8" y="101" width="184" height="11" rx="4" fill="var(--o-desk-top)" stroke="var(--o-desk-edge)" />
          <g className="o-lid">
            <rect x="73" y="79" width="54" height="22" rx="3" fill="var(--o-laptop)" stroke="var(--o-laptop-edge)" />
            <rect x="75" y="80.2" width="50" height="1.4" rx="0.7" fill="#fff" opacity="0.35" />
            {/* The logo on the lid, or a globe while the session is on the web. */}
            <g className="o-logo">
              {/* The hat from build/larp.svg (brim, its top, the cone), in the icon's 1024-unit space. */}
              <g transform="translate(100 90.4) scale(0.013) translate(-512 -492)">
                <path d="M868 784C868 819.3 708.6 848 512 848C315.4 848 156 819.3 156 784C156 748.7 315.4 720 512 720C708.6 720 868 748.7 868 784Z" fill="#a95a3b" />
                <path d="M163.3 771C196.8 741.9 340.2 720 512 720C683.8 720 827.2 741.9 860.7 771C827.2 800.1 683.8 822 512 822C340.2 822 196.8 800.1 163.3 771Z" fill="#c46f4c" />
                <path d="M262 798C304 604 372 410 452 282C512 186 600 136 708 156C780 170 828 216 848 282C800 250 736 244 694 274C630 320 652 560 762 798Z" fill="#e08a65" />
              </g>
            </g>
            <g className="o-only o-web">
              <circle cx="100" cy="90" r="6" fill={BLOBS.blue.color} />
              <ellipse className="o-globe" cx="100" cy="90" rx="2.6" ry="6" fill="none" stroke="#fff" strokeWidth="0.9" opacity="0.8" />
              <path d="M94 90 h12 M95 87 h10 M95 93 h10" stroke="#fff" strokeWidth="0.7" opacity="0.6" />
            </g>
          </g>
          <rect className="o-closed" x="72" y="96.5" width="56" height="4" rx="2" fill="var(--o-laptop)" stroke="var(--o-laptop-edge)" />
          <rect x="70" y="100" width="60" height="2.6" rx="1.3" fill="var(--o-laptop-edge)" />
          {/* A sticky note on the lid of a desk that is still to be taken. */}
          <g className="o-only o-queued">
            <rect x="89" y="82" width="22" height="16" rx="2" fill="#f5d36b" transform="rotate(-6 100 90)" />
            <text x="100" y="92.5" fontSize="7" fontWeight="700" textAnchor="middle" fill={INK} transform="rotate(-6 100 90)" fontFamily="var(--font-sans)">soon</text>
          </g>
          <DeskDeco id={id} />
        </g>
      </svg>

    </span>
  )
}
