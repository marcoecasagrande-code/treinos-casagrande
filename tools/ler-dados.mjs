// Leitura de diagnóstico: exporta coleções cifradas com a chave pública recebida (só quem tem a chave privada abre).
import admin from "firebase-admin";
import crypto from "node:crypto";
const SA = JSON.parse(process.env.FIREBASE_SA);
admin.initializeApp({ credential: admin.credential.cert(SA) });
const db = admin.firestore();
const pub = Buffer.from(process.env.CHAVE_PUB, "base64").toString("utf8");
const out = {};
for (const col of (process.env.COLECOES || "fichas,alice_fichas,sessoes,alice_sessoes").split(",")) {
  const q = await db.collection(col).get();
  out[col] = q.docs.map(d => ({ id: d.id, ...d.data() }));
}
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv);
const d = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const blob = JSON.stringify({ k: crypto.publicEncrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), d: d.toString("base64") });
console.log("TAMANHO", blob.length);
for (let i = 0; i < blob.length; i += 20000) console.log("PARTE" + String(i / 20000).padStart(4, "0") + " " + blob.slice(i, i + 20000));
