import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Quiz do Shake · Treinamento Coala',
  description: 'Treino sobre ingredientes e montagem dos milkshakes.',
  robots: { index: false, follow: false },
};

export default function QuizLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
