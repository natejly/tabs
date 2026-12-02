import { stageDispatch, stageGet } from './stage'

/** A file or canvas was renamed: every open tab of it takes the new name at once (the server's update signal carries no name). */
export function retitleOpenItem(id: string, title: string): void {
  for (const i of stageGet().items) if (i.item?.id === id) stageDispatch({ t: 'patch', id: i.id, patch: { title, item: { ...i.item, title } } })
}
