import assert from "node:assert/strict";
import test from "node:test";
import { analyzeEmployeeDocumentWithAi } from "@/lib/hr/employee-document-ai";
import { DOCUMENT_ANALYSIS_UNAVAILABLE } from "@/lib/hr/employee-document-options";

test("usa PDF como arquivo e JPG/PNG como imagem e preserva a revisão em caso de falha", async t => {
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key-for-mocked-fetch";
  t.after(() => {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  });
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    if (url.endsWith("/files")) return Response.json({ id: "synthetic-file" });
    if (url.endsWith("/responses")) return Response.json({ error: { message: "Invalid input: synthetic provider detail" } }, { status: 400 });
    return Response.json({ deleted: true });
  });

  for (const [mime, extension, purpose, inputType] of [
    ["application/pdf", "pdf", "user_data", "input_file"],
    ["image/jpeg", "jpg", "vision", "input_image"],
    ["image/png", "png", "vision", "input_image"],
  ]) {
    requests.length = 0;
    const result = await analyzeEmployeeDocumentWithAi({ file: new File(["synthetic"], "attachment", { type: mime }) });
    assert.equal(requests.length, 3);
    const upload = requests[0].init?.body as FormData;
    assert.equal((upload.get("file") as File).name, "document." + extension);
    assert.equal(upload.get("purpose"), purpose);
    assert.equal(JSON.parse(String(requests[1].init?.body)).input[0].content[0].type, inputType);
    assert.equal(requests[2].init?.method, "DELETE");
    assert.equal(result.provider, "local_fallback");
    assert.deepEqual(result.issues, [DOCUMENT_ANALYSIS_UNAVAILABLE]);
  }
});
