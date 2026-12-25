// Stands in for Google in the tests. It logs you in as whoever you say you are.
const { createServer } = require("http");
const { createHash, generateKeyPairSync, sign } = require("crypto");

const ISSUER = process.env.ISSUER;
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (text) => JSON.parse(Buffer.from(text, "base64url"));
const escape = (text) => text.replace(/[&"<]/g, (char) => `&#${char.charCodeAt(0)};`);

const idToken = ({ email, name, nonce, client_id }) => {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: ISSUER, aud: client_id, sub: email, email, email_verified: true, name, nonce, iat: now, exp: now + 60 };
  const content = `${encode({ alg: "RS256", kid: "test" })}.${encode(claims)}`;
  return `${content}.${sign("sha256", content, privateKey).toString("base64url")}`;
};

const loginPage = (query) => `<!doctype html><title>Fake Google</title><form action="/continue">
  ${[...query].map(([key, value]) => `<input type="hidden" name="${escape(key)}" value="${escape(value)}">`).join("")}
  <label>Email <input name="email"></label><label>Name <input name="name"></label>
  <button>Continue</button><button name="cancel" value="1">Cancel</button></form>`;

const read = async (request) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  return new URLSearchParams(body);
};

createServer(async (request, response) => {
  const { pathname, searchParams: query } = new URL(request.url, ISSUER);
  const json = (value, status = 200) =>
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));

  switch (pathname) {
    case "/.well-known/openid-configuration":
      return json({
        issuer: ISSUER,
        authorization_endpoint: `${process.env.PUBLIC_URL}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/keys`,
      });
    case "/keys":
      return json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" }] });
    case "/authorize":
      return response.writeHead(200, { "content-type": "text/html" }).end(loginPage(query));
    case "/continue": {
      const url = new URL(query.get("redirect_uri"));
      url.searchParams.set("state", query.get("state"));
      if (query.get("cancel")) url.searchParams.set("error", "access_denied");
      else url.searchParams.set("code", encode(Object.fromEntries(query)));
      return response.writeHead(302, { location: url.href }).end();
    }
    case "/token": {
      const body = await read(request);
      const login = decode(body.get("code"));
      const challenge = createHash("sha256").update(body.get("code_verifier")).digest("base64url");
      if (challenge !== login.code_challenge || body.get("redirect_uri") !== login.redirect_uri)
        return json({ error: "invalid_grant" }, 400);
      return json({ access_token: "unused", token_type: "Bearer", id_token: idToken(login) });
    }
    default:
      return response.writeHead(404).end();
  }
}).listen(4010);
