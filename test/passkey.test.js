// Login com a digital (passkeys). Banco simulado + leitor de digital simulado.
const request = require("supertest");
jest.mock("../src/models/User");
jest.mock("../src/models/Appointment");
jest.mock("../src/models/Note");
jest.mock("../src/models/ClientPreference");
jest.mock("../src/models/ReminderLog");
jest.mock("../src/models/Feedback");
jest.mock("../src/models/Announcement");
const User = require("../src/models/User");
const { tokenFor, FUTURE } = require("./helpers");
const { FakeAuthenticator } = require("./webauthn-sim");
const app = require("../src/app");

const RP = "agendaglamour.netlify.app";
const ORIGIN = "https://agendaglamour.netlify.app";
const ID = "64b0000000000000000000aa";

// Usuário "vivo" (com passkeys como array comum)
const mkUser = (over = {}) => ({
  _id: ID, businessId: "AAAA1111", email: "a@teste.com",
  trialEndsAt: FUTURE(), unlockedUntil: null, passkeys: [],
  toJSON() { return { _id: this._id, email: this.email, businessId: this.businessId }; },
  save: jest.fn(async () => {}),
  ...over,
});

let user, dev;
const auth = { Authorization: tokenFor(ID) };

beforeEach(() => {
  jest.clearAllMocks();
  user = mkUser();
  dev = new FakeAuthenticator({ rpID: RP, origin: ORIGIN });
  User.findById.mockImplementation(async () => user);
  User.findOne.mockImplementation(async (q) =>
    user.passkeys.some((k) => k.credentialId === q["passkeys.credentialId"]) ? user : null);
  User.effectiveStatus.mockReturnValue("trial");
});

// Faz o cadastro completo; devolve o id da digital
async function enroll(d = dev, label) {
  const o = await request(app).post("/api/auth/passkey/register/options").set(auth);
  expect(o.status).toBe(200);
  const r = await request(app).post("/api/auth/passkey/register/verify").set(auth)
    .send({ response: d.create(o.body.options), challengeToken: o.body.challengeToken, label });
  return r;
}
async function loginWith(d, opts = {}, body = {}) {
  const o = await request(app).post("/api/auth/passkey/login/options").send(body);
  expect(o.status).toBe(200);
  return request(app).post("/api/auth/passkey/login/verify")
    .send({ response: d.get(o.body.options, opts), challengeToken: o.body.challengeToken });
}

describe("cadastro da digital", () => {
  it("exige estar logado", async () => {
    expect((await request(app).post("/api/auth/passkey/register/options")).status).toBe(401);
    expect((await request(app).post("/api/auth/passkey/register/verify").send({})).status).toBe(401);
  });

  it("opções pedem digital do próprio aparelho com verificação obrigatória", async () => {
    const o = await request(app).post("/api/auth/passkey/register/options").set(auth);
    expect(o.body.options.rp.id).toBe(RP);
    expect(o.body.options.authenticatorSelection.userVerification).toBe("required");
    expect(o.body.options.authenticatorSelection.authenticatorAttachment).toBe("platform");
    expect(o.body.options.attestation).toBe("none");
  });

  it("cadastro válido guarda só a chave pública", async () => {
    const r = await enroll(dev, "Meu celular");
    expect(r.status).toBe(200);
    expect(r.body.credentialId).toBe(dev.id);
    expect(user.passkeys).toHaveLength(1);
    expect(user.passkeys[0].credentialId).toBe(dev.id);
    expect(user.passkeys[0].label).toBe("Meu celular");
    expect(JSON.stringify(user.passkeys)).not.toMatch(/PRIVATE|"d"/);
    expect(user.save).toHaveBeenCalled();
  });

  it("origem errada (site falso) é recusada", async () => {
    const o = await request(app).post("/api/auth/passkey/register/options").set(auth);
    const r = await request(app).post("/api/auth/passkey/register/verify").set(auth)
      .send({ response: dev.create(o.body.options, { origin: "https://site-falso.com" }), challengeToken: o.body.challengeToken });
    expect(r.status).toBe(400);
    expect(user.passkeys).toHaveLength(0);
  });

  it("sem verificação de usuário (digital não conferida) é recusada", async () => {
    const o = await request(app).post("/api/auth/passkey/register/options").set(auth);
    const r = await request(app).post("/api/auth/passkey/register/verify").set(auth)
      .send({ response: dev.create(o.body.options, { uv: false }), challengeToken: o.body.challengeToken });
    expect(r.status).toBe(400);
    expect(user.passkeys).toHaveLength(0);
  });

  it("desafio só vale uma vez e só para quem o pediu", async () => {
    const o = await request(app).post("/api/auth/passkey/register/options").set(auth);
    const body = { response: dev.create(o.body.options), challengeToken: o.body.challengeToken };
    expect((await request(app).post("/api/auth/passkey/register/verify").set(auth).send(body)).status).toBe(200);
    user.passkeys = [];
    expect((await request(app).post("/api/auth/passkey/register/verify").set(auth).send(body)).status).toBe(400);

    // desafio de outro usuário
    const o2 = await request(app).post("/api/auth/passkey/register/options").set(auth);
    const outro = { Authorization: tokenFor("64b0000000000000000000bb") };
    const r = await request(app).post("/api/auth/passkey/register/verify").set(outro)
      .send({ response: dev.create(o2.body.options), challengeToken: o2.body.challengeToken });
    expect(r.status).toBe(400);
  });

  it("desafio de LOGIN não serve para cadastrar", async () => {
    const lo = await request(app).post("/api/auth/passkey/login/options").send({});
    const r = await request(app).post("/api/auth/passkey/register/verify").set(auth)
      .send({ response: dev.create(lo.body.options), challengeToken: lo.body.challengeToken });
    expect(r.status).toBe(400);
  });

  it("limite de 5 aparelhos", async () => {
    for (let i = 0; i < 5; i++) user.passkeys.push({ credentialId: "id" + i, publicKey: "x", counter: 0 });
    const r = await request(app).post("/api/auth/passkey/register/options").set(auth);
    expect(r.status).toBe(409);
  });
});

describe("login com a digital", () => {
  beforeEach(async () => { expect((await enroll()).status).toBe(200); });

  it("digital correta devolve token e usuário (sem dados sensíveis)", async () => {
    const r = await loginWith(dev);
    expect(r.status).toBe(200);
    expect(r.body.token).toBeTruthy();
    expect(r.body.user.email).toBe("a@teste.com");
    expect(JSON.stringify(r.body)).not.toMatch(/passkeys|publicKey|passwordHash/);
  });

  it("o token serve para as rotas protegidas", async () => {
    const r = await loginWith(dev);
    const me = await request(app).get("/api/auth/verify").set("Authorization", `Bearer ${r.body.token}`);
    expect(me.status).toBe(200);
  });

  it("contador é atualizado e salvo", async () => {
    await loginWith(dev);
    expect(user.passkeys[0].counter).toBe(dev.counter);
    expect(user.save).toHaveBeenCalled();
  });

  it("restringe à digital lembrada quando o aparelho informa o id", async () => {
    const o = await request(app).post("/api/auth/passkey/login/options").send({ credentialId: dev.id });
    expect(o.body.options.allowCredentials).toEqual([{ id: dev.id, type: "public-key" }]);
    const sem = await request(app).post("/api/auth/passkey/login/options").send({});
    expect(sem.body.options.allowCredentials || []).toHaveLength(0);
  });

  it("assinatura de outro aparelho (chave diferente) é recusada", async () => {
    const intruso = new FakeAuthenticator({ rpID: RP, origin: ORIGIN });
    const r = await loginWith(dev, { signWith: intruso.privateKey });
    expect(r.status).toBe(401);
  });

  it("digital que não está cadastrada é recusada", async () => {
    const outro = new FakeAuthenticator({ rpID: RP, origin: ORIGIN });
    expect((await loginWith(outro)).status).toBe(401);
  });

  it("origem errada é recusada", async () => {
    expect((await loginWith(dev, { origin: "https://site-falso.com" })).status).toBe(401);
  });

  it("sem verificação de usuário é recusada", async () => {
    expect((await loginWith(dev, { uv: false })).status).toBe(401);
  });

  it("repetir a mesma resposta (replay) é recusado", async () => {
    const o = await request(app).post("/api/auth/passkey/login/options").send({});
    const body = { response: dev.get(o.body.options), challengeToken: o.body.challengeToken };
    expect((await request(app).post("/api/auth/passkey/login/verify").send(body)).status).toBe(200);
    expect((await request(app).post("/api/auth/passkey/login/verify").send(body)).status).toBe(401);
  });

  it("contador que não avança (aparelho clonado) é recusado", async () => {
    await loginWith(dev);              // contador sobe para 2 no servidor
    dev.counter = 0;                   // clone começando de novo
    expect((await loginWith(dev)).status).toBe(401);
  });

  it("desafio de CADASTRO não serve para entrar", async () => {
    const o = await request(app).post("/api/auth/passkey/register/options").set(auth);
    const r = await request(app).post("/api/auth/passkey/login/verify")
      .send({ response: dev.get(o.body.options), challengeToken: o.body.challengeToken });
    expect(r.status).toBe(401);
  });

  it("lixo no corpo não derruba o servidor", async () => {
    for (const body of [{}, { response: "x" }, { response: { id: "../../" }, challengeToken: "a" }, { response: { id: dev.id }, challengeToken: "invalido" }]) {
      const r = await request(app).post("/api/auth/passkey/login/verify").send(body);
      expect(r.status).toBe(401);
    }
  });
});

describe("gerenciar digitais", () => {
  it("listar e remover uma / todas (exige login)", async () => {
    expect((await request(app).get("/api/auth/passkey")).status).toBe(401);
    expect((await request(app).post("/api/auth/passkey/remove").send({})).status).toBe(401);

    await enroll(dev);
    const dev2 = new FakeAuthenticator({ rpID: RP, origin: ORIGIN });
    await enroll(dev2);
    const l = await request(app).get("/api/auth/passkey").set(auth);
    expect(l.body.count).toBe(2);

    const r1 = await request(app).post("/api/auth/passkey/remove").set(auth).send({ credentialId: dev.id });
    expect(r1.body.count).toBe(1);
    expect(user.passkeys[0].credentialId).toBe(dev2.id);

    const r2 = await request(app).post("/api/auth/passkey/remove").set(auth).send({});
    expect(r2.body.count).toBe(0);
  });

  it("depois de removida, a digital não entra mais", async () => {
    await enroll(dev);
    await request(app).post("/api/auth/passkey/remove").set(auth).send({ credentialId: dev.id });
    expect((await loginWith(dev)).status).toBe(401);
  });
});
