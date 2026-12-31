import type { BuiltReport } from "@app/core";
import { BarChart, DescriptionList, SimpleTable, Stack } from "@/components/ui";

/** A saved report drawn from its blocks: the same figures as in the email. */
export function BuiltReportView({ report }: { report: BuiltReport }) {
  return (
    <Stack gap={6}>
      {report.blocks.map((block) => (
        <section key={block.id}>
          <Stack gap={3}>
            <h2>{block.title}</h2>
            {block.lines.length > 0 && <DescriptionList items={block.lines.map((line) => ({ term: line.label, detail: line.value }))} />}
            {block.chart && block.chart.data.length > 1 && <BarChart height={160} label={block.chart.label} title={<span className="ui-muted">{block.chart.label}</span>} data={block.chart.data} />}
            {block.table && block.table.rows.length > 0 && <SimpleTable dense caption={block.title} columns={block.table.head.map((header, index) => ({ header, align: index ? "right" : "left" }))} rows={block.table.rows.map((cells, index) => ({ key: String(index), cells }))} />}
            {block.note && <div className="ui-muted">{block.note}</div>}
          </Stack>
        </section>
      ))}
    </Stack>
  );
}
