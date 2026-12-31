import { nested, type Enter, type Place } from './label.ts'
import { shownId } from './secrets.ts'

interface Selection {
  columns: Map<string, string>
  embeds: Map<string, { table: string; selection: Selection }>
}

const EMBED = /^(?:([\w$]+):)?([\w$]+)(?:![\w$]+)*\((.*)\)$/s
const RENAMED = /^([\w$]+):([\w$]+)(?:::[\w$]+)?$/
const CAST = /^([\w$]+)::[\w$]+$/

function split(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '(') depth++
    else if (char === ')') depth--
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index))
      start = index + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

export function parseSelect(select: string | null): Selection {
  const selection: Selection = { columns: new Map(), embeds: new Map() }
  for (const part of split((select ?? '').replace(/\s+/g, ''))) {
    const embed = EMBED.exec(part)
    if (embed) {
      selection.embeds.set(embed[1] ?? embed[2]!, { table: embed[2]!, selection: parseSelect(embed[3]!) })
      continue
    }
    const renamed = RENAMED.exec(part)
    if (renamed) selection.columns.set(renamed[1]!, renamed[2]!)
    const cast = CAST.exec(part)
    if (cast) selection.columns.set(cast[1]!, cast[1]!)
  }
  return selection
}

const selections = new WeakMap<Place, Selection>()

function row(table: string, selection: Selection, node: Record<string, unknown>, at: Place): Place {
  const place: Place = { object: table, rowId: shownId(node.id), path: '', key: at.key }
  if (selection.columns.size > 0) place.columns = selection.columns
  selections.set(place, selection)
  return place
}

/** Rows from PostgREST, such as Supabase's `from(table).select(...)`, labelled with their table, columns and `id`. */
export function postgrest(table: string, select: string | null): Enter {
  const top = parseSelect(select)
  return (node, at) => {
    if (at.object === null) return row(table, top, node, at)
    const parent = at.parentPlace ? selections.get(at.parentPlace) : undefined
    const direct = at.key !== null && (at.path === at.key || /^\[\d+\]$/.test(at.path.slice(at.key.length))) && at.path.startsWith(at.key)
    const embed = direct ? parent?.embeds.get(at.key!) : undefined
    return embed ? row(embed.table, embed.selection, node, at) : nested(node, at)
  }
}
