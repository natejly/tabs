import { t } from '../../../../../shared/i18n'
import { openView } from './CodeSessionTab'
import { requestDiffNav } from './diffNav'
import type { TabCtx } from './index'
import { ReviewGuide } from './ReviewGuide'
import { reviewApi } from './viewApi'

export default function GuideView({ session: s }: TabCtx) {
  return (
    <div className="stage-panel rg-panel">
      <ReviewGuide k={s.id} load={() => reviewApi.get(s.id)} write={() => reviewApi.write(s.id)} onOpen={(path) => { requestDiffNav(s.id, { mode: 'branch', path }); openView(s, 'diff', t('Diff')) }} />
    </div>
  )
}
