// Avisos do app Financeiro Casagrande: quando alguém registra uma conta ou um serviço ainda não pago,
// manda uma notificação (web push) aos celulares que ativaram os avisos no app. Sem servidor: roda no GitHub Actions.
// A chave VAPID sai da própria chave do Firebase (segredo FIREBASE_SA), então nenhum segredo novo fica guardado.
import admin from "firebase-admin";
import crypto from "node:crypto";
import webpush from "web-push";
const SA = JSON.parse(process.env.FIREBASE_SA);
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const d = crypto.createHmac("sha256", SA.private_key).update("faturas-vapid-v1").digest();
const ecdh = crypto.createECDH("prime256v1"); ecdh.setPrivateKey(d);
const PUB = b64u(ecdh.getPublicKey()), PRIV = b64u(d);
if (process.env.MOSTRAR_CHAVE) { console.log("VAPID_PUBLICA " + PUB); process.exit(0); }
webpush.setVapidDetails("mailto:marcoecasagrande@gmail.com", PUB, PRIV);
admin.initializeApp({ credential: admin.credential.cert(SA) });
const db = admin.firestore();
const snap = await db.collection("faturas").get();
const docs = snap.docs.map(x => ({ id: x.id, ...x.data() }));
const st = docs.find(x => x.id === "settings") || {}, eq = st.equipe || {};
const pessoas = eq.pessoas || [], pag = eq.pag || {}, agora = Date.now(), jan = 60 * 86400000;
const quemOk = () => true; // registros de todos
const addMes = (m, k) => { const [y, mm] = m.split("-").map(Number); const t = y * 12 + mm - 1 + k; return Math.floor(t / 12) + "-" + String(t % 12 + 1).padStart(2, "0"); };
const mesTxt = m => ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"][+m.slice(5, 7) - 1];
const itens = [];
for (const p of pessoas) {
  const ms = pag[p.id] || {};
  if (p.tipo === "conta" && p.ativo !== false && quemOk(p.criadoPor) && agora - (+p.criadoEm || 0) < jan && !Object.values(ms).some(r => r && r.pago))
    itens.push({ id: p.id, tipo: "conta", txt: "Conta nova: " + p.nome, quem: p.criadoPor });
  for (const [m, r] of Object.entries(ms)) {
    if (!r || typeof r !== "object") continue;
    if (quemOk(r.regPor) && agora - (+r.regEm || 0) < jan && r.pago !== true) itens.push({ id: p.id + "-" + m, tipo: "conta", txt: p.nome + " · " + mesTxt(m), quem: r.regPor });
    for (const a of r.at || []) if (quemOk(a.criadoPor) && agora - (+a.criadoEm || 0) < jan && a.pago !== true) itens.push({ id: a.id, tipo: "servico", txt: p.nome + " · serviço", quem: a.criadoPor });
    const mp = p.cobranca === "sessao" && p.ref !== "atual" ? addMes(m, 1) : m;
    for (const s of r.svLog || []) if (quemOk(s.criadoPor) && agora - (+s.criadoEm || 0) < jan && !(ms[mp] && ms[mp].pago)) itens.push({ id: s.id, tipo: "servico", txt: p.nome + " · atendimento", quem: s.criadoPor });
  }
}
for (const a of eq.avulsas || []) if (!a.pago && agora - (+a.criadoEm || 0) < jan) itens.push({ id: a.id, tipo: "conta", txt: "Conta avulsa: " + a.nome + (a.valor ? " · R$ " + (+a.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : ""), quem: a.criadoPor });
const estRef = db.collection("push_estado").doc("financeiro"), est = (await estRef.get()).data();
const vistos = new Set(est ? est.vistos || [] : itens.map(i => i.id));
const novos = itens.filter(i => !vistos.has(i.id));
console.log(`${itens.length} pendente(s), ${novos.length} novo(s)${est ? "" : " (primeira rodada: só anota)"}`);
const subs = docs.filter(x => x.kind === "push" && x.sub && x.sub.endpoint);
if (process.env.TESTE && subs.length) novos.splice(0, novos.length, { id: "teste", tipo: "conta", txt: "Teste de aviso do Financeiro Casagrande", quem: "Claude" });
if (novos.length && subs.length) {
  const um = novos.length === 1, n = novos[0];
  const title = um ? (n.tipo === "servico" ? "❗ Serviço registrado" : "❗ Conta registrada") : `❗ ${novos.length} registros novos`;
  const body = um ? `${n.txt}${n.quem ? " · por " + n.quem : ""}` : novos.slice(0, 4).map(i => i.txt).join("\n");
  const payload = JSON.stringify({ title, body, n: itens.length, tag: "financeiro-registros" });
  for (const s of subs) {
    try { await webpush.sendNotification(s.sub, payload, { TTL: 86400 }); console.log("✓ enviado", s.id); }
    catch (e) { console.log("✗", s.id, e.statusCode || e.message); if (e.statusCode === 404 || e.statusCode === 410) await db.collection("faturas").doc(s.id).delete(); }
  }
}
for (const i of itens) vistos.add(i.id);
console.log(subs.length + " celular(es) com avisos ativados");
await estRef.set({ vistos: [...vistos].slice(-800), em: agora });
