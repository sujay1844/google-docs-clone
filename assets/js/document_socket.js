import { Socket } from "phoenix";
import { clientId, name } from "./identity";

// The server only reads the login session when the CSRF token is sent along.
const csrfToken = document.querySelector("meta[name=csrf-token]").content;
const socket = new Socket("/socket", { params: { _csrf_token: csrfToken } });

const id = window.props.document_id;
const channel = socket.channel("document:" + id, { client_id: clientId, name });

const join = channel
  .join()
  .receive("ok", (resp) => {
    console.log("Joined successfully", resp);
  })
  .receive("error", (resp) => {
    console.log("Unable to join", resp);
  });

// Called once everything listens, because nothing the server says is repeated.
const connect = () => socket.connect();

export { channel, connect, join };
