// Mounts the plugin's real panel component.
import "../app";
import { createRoot } from "react-dom/client";
import { registered } from "./sdk-app";

const Panel = registered.panel;
if (Panel === null) throw new Error("the plugin registered no panel");
createRoot(document.getElementById("root")!).render(<Panel />);
