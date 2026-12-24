import { MapView, MAP_VIEW_ID, mapViewOptions } from '@/bases/MapView'
import { t } from '@/i18n'
import { CHART_VIEW_ID, ChartView } from '@/bases/ChartView'
import { BaseProbeView, probeFor } from '@/analytics/sources/baseProbe'
import { FIND_AND_REPLACE_VIEW_ID, FindAndReplaceView } from '@/bases/FindAndReplaceView'
import { CALENDAR_VIEW_ID, CalendarView, calendarViewOptions } from '@/bases/CalendarView'
import { TIMELINE_VIEW_ID, TimelineView, timelineViewOptions } from '@/bases/TimelineView'
import type { Plugin } from 'obsidian'
import { printableBasesView } from '@/bases/PrintView'

/** Startup section; called at its original lifecycle position. */
export function registerBasesViews(plugin: Plugin) {
  // Custom Bases view types for finance
  plugin.registerBasesView(CHART_VIEW_ID, {
    name: t('screens.bases.chart'),
    icon: 'chart-line',
    // Inside an offscreen probe host the same id reads a base's rows for the analytics tools
    // instead of drawing them — see `analytics/sources/baseProbe.ts`.
    factory: (controller, containerEl) => {
      const probe = probeFor(containerEl)
      return probe
        ? new BaseProbeView(controller, CHART_VIEW_ID, probe)
        : printableBasesView(new ChartView(controller, containerEl), containerEl)
    },
    options: () => [
      {
        key: 'chartType',
        type: 'dropdown' as const,
        displayName: t('screens.bases.chartType'),
        default: 'line',
        options: {
          line: t('screens.bases.line'),
          bar: t('screens.bases.bar'),
          scatter: t('screens.bases.scatter'),
        },
      },
      {
        key: 'dateProperty',
        type: 'property' as const,
        displayName: t('screens.bases.dateX'),
        placeholder: t('screens.bases.dateXHint'),
      },
      {
        key: 'groupProperty',
        type: 'property' as const,
        displayName: t('screens.bases.group'),
        placeholder: t('screens.bases.groupHint'),
      },
      {
        key: 'showDots',
        type: 'toggle' as const,
        displayName: t('screens.bases.dots'),
        default: false,
      },
      {
        key: 'logScale',
        type: 'toggle' as const,
        displayName: t('screens.bases.log'),
        default: false,
      },
      {
        key: 'dualAxis',
        type: 'toggle' as const,
        displayName: t('screens.bases.dual'),
        default: false,
      },
      {
        key: 'timeAxis',
        type: 'toggle' as const,
        displayName: t('screens.bases.timeAxis'),
        default: false,
      },
      {
        key: 'chartHeight',
        type: 'slider' as const,
        displayName: t('screens.bases.height'),
        default: 500,
        min: 200,
        max: 1000,
        step: 50,
      },
    ],
  })

  plugin.registerBasesView(FIND_AND_REPLACE_VIEW_ID, {
    name: t('screens.replace.title'),
    icon: 'replace-all',
    factory: (controller, containerEl) =>
      printableBasesView(new FindAndReplaceView(controller, containerEl), containerEl),
  })

  // The notes a base finds on a month, a week or a year, placed by a date property.
  plugin.registerBasesView(CALENDAR_VIEW_ID, {
    name: t('area.calendar'),
    icon: 'calendar-days',
    factory: (controller, containerEl) =>
      printableBasesView(new CalendarView(controller, containerEl), containerEl),
    options: calendarViewOptions,
  })

  // History: people, events and eras on one line of years, placed by dates as notes write them.
  plugin.registerBasesView(TIMELINE_VIEW_ID, {
    name: t('area.timeline'),
    icon: 'gantt-chart',
    factory: (controller, containerEl) =>
      printableBasesView(new TimelineView(controller, containerEl), containerEl),
    options: timelineViewOptions,
  })
  plugin.registerBasesView(MAP_VIEW_ID, {
    name: t('maps.viewName'),
    icon: 'map',
    factory: (controller, containerEl) =>
      printableBasesView(new MapView(controller, containerEl), containerEl),
    options: mapViewOptions,
  })
}
