import { Socket } from "phoenix";
import { clientId, name } from "./identity";

let socket = new Socket("/socket", { params: { token: window.userToken } });
socket.connect();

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

export { channel, join };
