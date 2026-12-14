"use client";

import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { IncompleteDirectoryError } from "@/lib/complete-data-resource";

export function UsersDirectoryFailure({ onRetry }: { onRetry: () => void }) {
  return <div className="m-6 space-y-3 rounded-lg border p-6" role="alert">
    <p>Não foi possível carregar o diretório completo de pessoas. Tente novamente para continuar.</p>
    <Button variant="outline" onClick={onRetry}>Tentar novamente</Button>
  </div>;
}

export class UsersDirectoryBoundary extends Component<{ children: ReactNode; onRetry: () => void; resetKey: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(error: Error) {
    if (!(error instanceof IncompleteDirectoryError)) throw error;
    return { failed: true };
  }
  componentDidUpdate(previous: Readonly<{ resetKey: string }>) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <UsersDirectoryFailure onRetry={() => { this.props.onRetry(); this.setState({ failed: false }); }} />;
  }
}
