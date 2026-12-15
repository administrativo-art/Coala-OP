import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import { COUNTING_HUB } from "../navigation";

/** This module's named return always opens the board, regardless of browser history. */
export function CountingKanbanReturn() {
  return <Button asChild variant="ds-secondary" size="md" className="min-h-11">
    <Link href={COUNTING_HUB}><ArrowLeft className="mr-2 h-4 w-4" aria-hidden />Voltar ao Kanban</Link>
  </Button>;
}
