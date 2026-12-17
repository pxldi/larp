// Settings → Agents → Model choice (shared/model-choice.mts): which agent, model and effort each tier of "Auto"
// starts with, whether helpers get Auto and when to offer a stronger model.
import type { AgentInfo, DaemonConfig } from '../../../../shared/protocol'
import { type Tier, type TierChoice, MODEL_CHOICE_DEFAULTS, TIER_NAMES, TIER_TEXT, TIERS } from '../../../../shared/model-choice.mts'
import type { AskConfig } from '../../../../shared/clarify.mts'
import { ModelMenu, Seg } from '@/components/ComposerMenus'
import type { AgentKind } from '../../../../shared/agent-kind.mts'
import { AgyModelMenu, CodexModelMenu } from '@/components/AgentBits'
import { Group, Item, Switch } from './ui'

type Change = (c: Partial<DaemonConfig> | { modelChoice: unknown }) => void

export function ModelChoiceSettings({ cfg, change, agy, codex }: {
  cfg: DaemonConfig | null; change: Change; agy?: AgentInfo; codex?: AgentInfo
}) {
  const mc = cfg?.modelChoice ?? MODEL_CHOICE_DEFAULTS
  const agents: { v: AgentKind; label: string }[] = [{ v: 'claude', label: 'Claude' }]
  if (agy?.installed || TIERS.some((tier) => mc.tiers[tier].agent === 'agy')) agents.push({ v: 'agy', label: 'Antigravity' })
  if (codex?.installed || TIERS.some((tier) => mc.tiers[tier].agent === 'codex')) agents.push({ v: 'codex', label: 'Codex' })
  const set = (tier: Tier, c: TierChoice): void => change({ modelChoice: { tiers: { [tier]: c } } })
  return (
    <>
      <Group
        title="Model choice"
        text="“Auto” in New session, and helpers started without a model: a small model reads the task and a few facts about the folder (file names only) and picks a tier. Any failure starts on Standard."
      >
        {TIERS.map((t) => {
          const c = mc.tiers[t]
          return (
            <Item key={t} label={TIER_NAMES[t]} text={TIER_TEXT[t]}>
              <div data-tier={t} className="flex items-center gap-1.5">
                {agents.length > 1 && (
                  <div className="min-w-[155px]">
                    <Seg
                      options={agents}
                      value={c.agent}
                      onChange={(agent) => set(t, agent === 'claude' ? MODEL_CHOICE_DEFAULTS.tiers[t] : { agent, model: null, effort: null })}
                    />
                  </div>
                )}
                <div className="w-[170px]">
                  {c.agent === 'agy' ? (
                    <AgyModelMenu models={agy?.models ?? []} model={c.model} onModel={(model) => set(t, { agent: 'agy', model, effort: null })} />
                  ) : c.agent === 'codex' ? (
                    <CodexModelMenu models={codex?.models ?? []} model={c.model} effort={c.effort} onPick={(model, effort) => set(t, { agent: 'codex', model, effort })} />
                  ) : (
                    <ModelMenu model={c.model} effort={c.effort} onModel={(model) => set(t, { ...c, agent: 'claude', model })} onEffort={(effort) => set(t, { ...c, agent: 'claude', effort })} bordered />
                  )}
                </div>
              </div>
            </Item>
          )
        })}
        <Item label="Helpers" text="A helper a session starts without naming a model gets Auto too. Off: the account's default, as before.">
          <Switch label="Auto for helpers" on={mc.helpers} disabled={!cfg} onChange={(helpers) => change({ modelChoice: { helpers } })} />
        </Item>
        <Item
          label="Stronger model after repeated failures"
          text="Offer the next tier when a session repeats the same failure twice on Light or Standard. You can also ask for a stronger model in the session."
        >
          <Switch label="Stronger model after repeated failures" on={mc.escalate} disabled={!cfg} onChange={(escalate) => change({ modelChoice: { escalate } })} />
        </Item>
      </Group>
      <AskSettings cfg={cfg} change={change} />
    </>
  )
}

/** Clarify before start (shared/clarify.mts): where the same call's questions stop a start until they are answered. */
function AskSettings({ cfg, change }: { cfg: DaemonConfig | null; change: Change }) {
  const ask = (cfg?.modelChoice ?? MODEL_CHOICE_DEFAULTS).ask
  const set = (k: keyof AskConfig, on: boolean): void => change({ modelChoice: { ask: { [k]: on } } })
  return (
    <Group
      title="Ask before starting when the task is unclear"
      text="The call that picks the tier also names what a brief leaves open (scope, target, what counts as done), up to four questions. A clear brief gets none and starts at once. The answers go into the brief as a short Clarified block."
    >
      <Item label="New session" text="One card with the questions before the session starts; Start anyway keeps the brief as it is. Each start has its own Clarify first switch.">
        <Switch label="Ask in New session" on={ask.newSession} disabled={!cfg} onChange={(on) => set('newSession', on)} />
      </Item>
      <Item label="Helpers" text="The questions go back to the lead as start_helper's result; it answers them or asks you. A lead can ask for this on a single start too.">
        <Switch label="Ask for helpers" on={ask.helpers} disabled={!cfg} onChange={(on) => set('helpers', on)} />
      </Item>
    </Group>
  )
}
