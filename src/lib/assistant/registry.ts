/**
 * All the assistant's tools in one list: the read-only ones (tools.ts), then
 * the ones that prepare proposals and files (actions.ts), then product pages
 * and photos (product-media.ts).
 */
import { ACTION_TOOLS, makeFile } from './actions'
import { MEDIA_TOOLS } from './product-media'
import { READ_TOOLS, definitionsOf, runToolIn, statusIn, type AssistantTool, type ToolContext } from './tools'
import { OFFICE_TOOLS, SELF_TOOLS } from './self-tools'
import { isFull, type Who } from './scope'
import { outOfScope } from './guard'
import { STAFF_ACTION_TOOLS } from './staff-actions'

export const ASSISTANT_TOOLS = [...READ_TOOLS, ...ACTION_TOOLS, ...MEDIA_TOOLS]

export function toolDefinitions() {
  return definitionsOf(ASSISTANT_TOOLS)
}

export function runTool(ctx: ToolContext, name: string, input: unknown) {
  return runToolIn(ASSISTANT_TOOLS, ctx, name, input)
}

export function toolStatus(name: string) {
  return statusIn(ASSISTANT_TOOLS, name)
}

/**
 * The tools this person gets. An admin (and the CEO) gets them all. Everybody
 * else gets only what their roles cover, and the "only me" tools, which read
 * about them alone (self-tools.ts). This list is what keeps a seller from a
 * colleague's sales: there is no tool for it.
 *
 * `actions`: the switch „Действия за служителите“ in Настройки → AI. When it is
 * on, people also get cards for what they can do on their own screens
 * (staff-actions.ts) and a file of their own figures (make_file).
 */
export function toolsFor(who: Pick<Who, 'roles'>, opts: { actions?: boolean } = {}): AssistantTool[] {
  const a = STAFF_ACTION_TOOLS
  if (isFull(who)) return [...ASSISTANT_TOOLS, SELF_TOOLS.myLeave, a.myTasks, a.proposeLeave, a.proposeTaskDone]
  const r = who.roles
  const out = new Map<string, AssistantTool>()
  const add = (...ts: AssistantTool[]) => ts.forEach(t => out.set(t.name, t))
  if (r.includes('seller')) add(SELF_TOOLS.productInfo, SELF_TOOLS.mySales, SELF_TOOLS.myStoreArrivals, SELF_TOOLS.myRequests)
  if (r.includes('accountant')) add(SELF_TOOLS.mySales)
  if (r.includes('office')) add(SELF_TOOLS.productInfo, ...OFFICE_TOOLS)
  if (r.includes('driver')) add(SELF_TOOLS.myTrips)
  add(SELF_TOOLS.myLeave, a.myTasks, outOfScope)
  if (opts.actions) {
    if (r.includes('seller')) add(a.proposeStockRequest)
    add(a.proposeLeave, a.proposeTaskDone, makeFile)
  }
  return [...out.values()]
}

/** What make_file may draw a table from: the person's own look-ups, nothing that prepares or writes. */
export function readableFor(tools: AssistantTool[]): AssistantTool[] {
  return tools.filter(t => !t.name.startsWith('propose_') && t.name !== 'make_file' && t.name !== 'out_of_scope')
}
