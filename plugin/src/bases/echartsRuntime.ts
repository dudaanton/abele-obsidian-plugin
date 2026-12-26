import { use, init, registerTheme } from 'echarts/core'
import { LineChart, BarChart, PieChart, HeatmapChart, ScatterChart } from 'echarts/charts'
import {
  CalendarComponent,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  VisualMapComponent,
  MarkLineComponent,
  MarkAreaComponent,
  DataZoomInsideComponent,
} from 'echarts/components'
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers'

let registered = false

/** The chart library, evaluated by the build on the first call (`scripts/deferred-package.mjs`). */
export function chartLibrary() {
  if (!registered) {
    use([
      LineChart,
      BarChart,
      PieChart,
      HeatmapChart,
      ScatterChart,
      CalendarComponent,
      GridComponent,
      TooltipComponent,
      LegendComponent,
      TitleComponent,
      VisualMapComponent,
      MarkLineComponent,
      MarkAreaComponent,
      DataZoomInsideComponent,
      CanvasRenderer,
      SVGRenderer,
    ])
    registered = true
  }
  return { init, registerTheme }
}
