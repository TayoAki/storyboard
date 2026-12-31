"use client";

import { Button } from "@/components/ui";

export const PrintButton = () => <Button variant="primary" icon="download" onClick={() => window.print()}>Print or save as PDF</Button>;
