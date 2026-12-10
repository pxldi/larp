import * as React from "react"
import { cn } from "@/lib/utils"
import { Tooltip as TooltipPrimitive } from "radix-ui"
import { Kbd, KbdGroup } from "@/components/ui/kbd"

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  onPointerMove,
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      // data-slot is overwritten when another Radix trigger shares the element (a row's context menu).
      data-tooltip-trigger=""
      // A trigger inside another one (a tag in a tab, a badge in a row) shows its own tooltip:
      // preventDefault keeps Radix from opening the outer one over it.
      onPointerMove={(e) => {
        onPointerMove?.(e)
        const inner = (e.target as Element).closest("[data-tooltip-trigger]")
        if (inner && inner !== e.currentTarget) e.preventDefault()
      }}
      // Menus and popovers hand focus back to their trigger when they close; only keyboard focus shows the tooltip.
      onFocus={(e) => {
        onFocus?.(e)
        if (!e.currentTarget.matches(":focus-visible")) e.preventDefault()
      }}
      {...props}
    />
  )
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-[100] w-fit origin-(--radix-tooltip-content-transform-origin) animate-in px-3 py-1.5 text-xs text-balance fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        {/* The menus' surface and hairline (styles.css): the two outer edges of the square carry the border. */}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] border-r border-b border-line-strong bg-surface fill-surface" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

/** Text cut off on screen: the element or one of its truncating descendants is narrower (or lower) than its text. */
function isCut(el: Element | null): boolean {
  if (!el) return false
  const sel = ".truncate, [class*='line-clamp']"
  const all = [...(el.matches(sel) ? [el] : []), ...el.querySelectorAll(sel)]
  return all.some((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 1)
}

/**
 * The app's tooltip around one element, in place of a native title. The child must take a ref
 * (a DOM element or a forwardRef component). No label, no tooltip: callers pass null where the
 * text is already on screen. With `cut`, it opens only while the trigger's text is cut off, so a
 * name that fits gets no tooltip.
 */
function Hint({
  label,
  keys,
  side = "top",
  align,
  delay,
  cut,
  className,
  children,
}: {
  label: React.ReactNode
  keys?: string[]
  side?: React.ComponentProps<typeof TooltipPrimitive.Content>["side"]
  align?: React.ComponentProps<typeof TooltipPrimitive.Content>["align"]
  delay?: number
  cut?: boolean
  className?: string
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  if (label == null || label === false || label === "") return <>{children}</>
  return (
    <Tooltip
      delayDuration={delay}
      open={cut ? open : undefined}
      onOpenChange={cut ? (o) => setOpen(o && isCut(trigger.current)) : undefined}
    >
      <TooltipTrigger asChild ref={trigger}>{children}</TooltipTrigger>
      <TooltipContent
        side={side}
        align={align}
        sideOffset={4}
        className={cn(keys ? "flex items-center gap-2" : "max-w-80 whitespace-pre-line", className)}
      >
        {label}
        {keys && (
          <KbdGroup>
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </KbdGroup>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, Hint }
