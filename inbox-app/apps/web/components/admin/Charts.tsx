"use client";

import { BarChart, LineChart, type BarChartProps, type LineChartProps } from "@/components/ui";
import { count, dollars } from "./text";

/** The kit's charts with the number format chosen by name: a page on the server cannot hand a function to the browser. */
const FORMAT = { count, dollars };
type Named = { format?: keyof typeof FORMAT };
export const Lines = ({ format = "count", ...props }: Omit<LineChartProps, "format"> & Named) => <LineChart {...props} format={FORMAT[format]} />;
export const Bars = ({ format = "count", ...props }: Omit<BarChartProps, "format"> & Named) => <BarChart {...props} format={FORMAT[format]} />;
