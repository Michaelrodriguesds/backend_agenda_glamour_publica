// Leitor de digital SIMULADO (só para testes): gera o que um celular enviaria
// no cadastro (attestation "none") e no login (assertion), assinando com ES256.
const crypto = require("crypto");

// Mini-codificador CBOR (só o necessário: inteiros, texto, bytes, mapas)
function cbor(v) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
    throw new Error("grande demais");
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) {
    return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  }
  throw new Error("tipo não suportado");
}
const b64u = (b) => Buffer.from(b).toString("base64url");
const sha256 = (b) => crypto.createHash("sha256").update(b).digest();

class FakeAuthenticator {
  constructor({ rpID, origin }) {
    this.rpID = rpID; this.origin = origin;
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    this.jwk = publicKey.export({ format: "jwk" });
    this.credId = crypto.randomBytes(32);
    this.counter = 0;
  }
  get id() { return b64u(this.credId); }

  _flags({ attested, uv = true }) { return 0x01 | (uv ? 0x04 : 0) | (attested ? 0x40 : 0); }

  // Resposta do cadastro (navigator.credentials.create)
  create(options, { origin = this.origin, rpID = this.rpID, uv = true } = {}) {
    const coseKey = cbor(new Map([
      [1, 2], [3, -7], [-1, 1],
      [-2, Buffer.from(this.jwk.x, "base64url")],
      [-3, Buffer.from(this.jwk.y, "base64url")],
    ]));
    const counter = Buffer.alloc(4);
    const idLen = Buffer.alloc(2); idLen.writeUInt16BE(this.credId.length);
    const authData = Buffer.concat([
      sha256(Buffer.from(rpID)), Buffer.from([this._flags({ attested: true, uv })]), counter,
      Buffer.alloc(16), idLen, this.credId, coseKey,
    ]);
    const attestationObject = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin, crossOrigin: false }));
    return {
      id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {},
      authenticatorAttachment: "platform",
      response: { attestationObject: b64u(attestationObject), clientDataJSON: b64u(clientDataJSON), transports: ["internal"] },
    };
  }

  // Resposta do login (navigator.credentials.get)
  get(options, { origin = this.origin, rpID = this.rpID, uv = true, signWith } = {}) {
    this.counter += 1;
    const counter = Buffer.alloc(4); counter.writeUInt32BE(this.counter);
    const authData = Buffer.concat([sha256(Buffer.from(rpID)), Buffer.from([this._flags({ attested: false, uv })]), counter]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin, crossOrigin: false }));
    const signed = Buffer.concat([authData, sha256(clientDataJSON)]);
    const signature = crypto.sign("sha256", signed, signWith || this.privateKey); // DER, como o WebAuthn espera
    return {
      id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {},
      authenticatorAttachment: "platform",
      response: { authenticatorData: b64u(authData), clientDataJSON: b64u(clientDataJSON), signature: b64u(signature) },
    };
  }
}
module.exports = { FakeAuthenticator };
