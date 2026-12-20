import { secureRoute } from "@/lib/security/secure-route.server";
import { publicRoute } from "@/lib/security/portal-route.server";
import { NextResponse } from 'next/server';

/**
 * Retorna a lista de usuários do Bizneo.
 * O cliente faz o match por email com os usuários locais e atualiza o Firestore diretamente.
 */
export const GET = secureRoute(publicRoute("GET", "/api/integrations/bizneo/sync-users"), async () => {
  return NextResponse.json(
    {
      success: false,
      error: 'A importação de colaboradores do Bizneo está desativada. Cadastros devem ser feitos no Coala One.',
    },
    { status: 410 },
  );
});
