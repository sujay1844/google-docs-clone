import { forgetPage } from "./offline";
import { forgetSent } from "./storage";

// This person may have been able to open the document before.
forgetPage();
forgetSent(decodeURIComponent(location.pathname.split("/")[2]));
