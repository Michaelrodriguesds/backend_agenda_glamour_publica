// ── Login com a digital no navegador/app instalado (passkeys / WebAuthn) ──
// Nenhuma senha fica no aparelho: o aparelho guarda uma chave privada protegida
// pela digital; aqui no servidor fica só a chave PÚBLICA. No login o servidor
// manda um desafio, o aparelho o assina (após a digital) e o servidor confere.
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require("@simplewebauthn/server");
const User = require("../models/User");

const MAX_PASSKEYS = 5;
const CHALLENGE_TTL_S = 5 * 60;

// Endereço do site: o RP ID é o domínio; a origem é o endereço completo (https).
const rpID = () => process.env.WEBAUTHN_RP_ID || "agendaglamour.netlify.app";
const origins = () =>
  (process.env.WEBAUTHN_ORIGINS || "https://agendaglamour.netlify.app")
    .split(",").map((s) => s.trim()).filter(Boolean);

// ── Desafio assinado (sem guardar nada no servidor) ──────────────
// Vale por 5 min, só para a finalidade certa (cadastro/login) e uma única vez.
const secret = () => `${process.env.JWT_SECRET}:passkey`;
const used = new Map(); // jti → expira em (ms)
const markUsed = (jti, expMs) => {
  const now = Date.now();
  for (const [k, v] of used) if (v < now) used.delete(k);
  if (used.has(jti)) return false;
  used.set(jti, expMs);
  return true;
};
const signChallenge = (challenge, purpose, uid) =>
  jwt.sign({ ch: challenge, p: purpose, uid: uid || null, jti: crypto.randomBytes(12).toString("hex") },
    secret(), { expiresIn: CHALLENGE_TTL_S });
const readChallenge = (token, purpose, uid) => {
  let d;
  try { d = jwt.verify(String(token || ""), secret()); } catch (_) { return null; }
  if (d.p !== purpose) return null;
  if (purpose === "reg" && d.uid !== uid) return null;
  if (!markUsed(d.jti, d.exp * 1000)) return null; // já usado
  return d.ch;
};

const signToken = (user) =>
  jwt.sign({ id: user._id.toString(), businessId: user.businessId, email: user.email },
    process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || "30d" });
const publicUser = (user) => {
  const obj = user.toJSON ? user.toJSON() : user;
  obj.planStatus = User.effectiveStatus(user);
  return obj;
};

const isB64url = (s) => typeof s === "string" && s.length > 0 && s.length < 1400 && /^[A-Za-z0-9_-]+$/.test(s);
const toU8 = (b64) => new Uint8Array(Buffer.from(b64, "base64url"));

// ─── Cadastro da digital (usuário já logado) ─────────────────────
// POST /api/auth/passkey/register/options
exports.registerOptions = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(401).json({ error: "Usuário não encontrado" });
    const existing = user.passkeys || [];
    if (existing.length >= MAX_PASSKEYS) {
      return res.status(409).json({ error: `Limite de ${MAX_PASSKEYS} aparelhos. Desative algum antes.` });
    }
    const options = await generateRegistrationOptions({
      rpName: "BelaAgenda",
      rpID: rpID(),
      userName: user.email,
      userID: new Uint8Array(Buffer.from(user._id.toString())),
      attestationType: "none",
      excludeCredentials: existing.map((c) => ({ id: c.credentialId, transports: c.transports })),
      authenticatorSelection: {
        authenticatorAttachment: "platform", // a digital do próprio aparelho
        residentKey: "preferred",
        userVerification: "required",        // exige a digital (não só tocar)
      },
    });
    res.json({ options, challengeToken: signChallenge(options.challenge, "reg", user._id.toString()) });
  } catch (error) {
    console.error("passkey registerOptions:", error);
    res.status(500).json({ error: "Erro ao preparar a digital" });
  }
};

// POST /api/auth/passkey/register/verify  Body: { response, challengeToken, label? }
exports.registerVerify = async (req, res) => {
  try {
    const { response, challengeToken } = req.body || {};
    const challenge = readChallenge(challengeToken, "reg", String(req.user.id));
    if (!challenge || !response || typeof response !== "object") {
      return res.status(400).json({ error: "Pedido expirado. Tente ativar de novo." });
    }
    const user = await User.findById(req.user.id);
    if (!user) return res.status(401).json({ error: "Usuário não encontrado" });
    if ((user.passkeys || []).length >= MAX_PASSKEYS) {
      return res.status(409).json({ error: `Limite de ${MAX_PASSKEYS} aparelhos. Desative algum antes.` });
    }

    let v;
    try {
      v = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: origins(),
        expectedRPID: rpID(),
        requireUserVerification: true,
      });
    } catch (err) {
      return res.status(400).json({ error: "Não foi possível confirmar a digital" });
    }
    if (!v.verified || !v.registrationInfo) {
      return res.status(400).json({ error: "Não foi possível confirmar a digital" });
    }
    const c = v.registrationInfo.credential;
    if ((user.passkeys || []).some((k) => k.credentialId === c.id)) {
      return res.status(409).json({ error: "Esta digital já está ativada" });
    }
    user.passkeys.push({
      credentialId: c.id,
      publicKey: Buffer.from(c.publicKey).toString("base64url"),
      counter: c.counter || 0,
      transports: c.transports || [],
      label: String(req.body.label || "").slice(0, 40),
    });
    await user.save();
    res.json({ ok: true, credentialId: c.id });
  } catch (error) {
    console.error("passkey registerVerify:", error);
    res.status(500).json({ error: "Erro ao ativar a digital" });
  }
};

// ─── Login com a digital (pública) ───────────────────────────────
// POST /api/auth/passkey/login/options  Body: { credentialId? }
exports.loginOptions = async (req, res) => {
  try {
    const id = req.body?.credentialId;
    const options = await generateAuthenticationOptions({
      rpID: rpID(),
      userVerification: "required",
      // Se o aparelho lembra qual é a sua digital, restringe a ela; senão o
      // navegador mostra as digitais salvas para este site.
      allowCredentials: isB64url(id) ? [{ id }] : [],
    });
    res.json({ options, challengeToken: signChallenge(options.challenge, "auth", null) });
  } catch (error) {
    console.error("passkey loginOptions:", error);
    res.status(500).json({ error: "Erro ao preparar o login" });
  }
};

// POST /api/auth/passkey/login/verify  Body: { response, challengeToken }
exports.loginVerify = async (req, res) => {
  const fail = () => res.status(401).json({ error: "Não foi possível entrar com a digital" });
  try {
    const { response, challengeToken } = req.body || {};
    if (!response || typeof response !== "object" || !isB64url(response.id)) return fail();
    const challenge = readChallenge(challengeToken, "auth");
    if (!challenge) return fail();

    const user = await User.findOne({ "passkeys.credentialId": response.id });
    if (!user) return fail();
    const k = user.passkeys.find((p) => p.credentialId === response.id);
    if (!k) return fail();

    let v;
    try {
      v = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: origins(),
        expectedRPID: rpID(),
        requireUserVerification: true,
        credential: {
          id: k.credentialId,
          publicKey: toU8(k.publicKey),
          counter: k.counter || 0,
          transports: k.transports,
        },
      });
    } catch (err) {
      return fail();
    }
    if (!v.verified) return fail();

    k.counter = v.authenticationInfo.newCounter;
    await user.save();
    res.json({ message: "Login realizado com sucesso", token: signToken(user), user: publicUser(user) });
  } catch (error) {
    console.error("passkey loginVerify:", error);
    res.status(500).json({ error: "Erro ao fazer login" });
  }
};

// ─── Gerenciar (logado) ──────────────────────────────────────────
// GET /api/auth/passkey → { count, credentialIds }
exports.list = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(401).json({ error: "Usuário não encontrado" });
    const ids = (user.passkeys || []).map((k) => k.credentialId);
    res.json({ count: ids.length, credentialIds: ids });
  } catch (error) {
    res.status(500).json({ error: "Erro ao consultar" });
  }
};

// POST /api/auth/passkey/remove  Body: { credentialId? }  (sem id = remove todas)
exports.remove = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(401).json({ error: "Usuário não encontrado" });
    const id = req.body?.credentialId;
    user.passkeys = isB64url(id) ? user.passkeys.filter((k) => k.credentialId !== id) : [];
    await user.save();
    res.json({ ok: true, count: user.passkeys.length });
  } catch (error) {
    console.error("passkey remove:", error);
    res.status(500).json({ error: "Erro ao desativar" });
  }
};
