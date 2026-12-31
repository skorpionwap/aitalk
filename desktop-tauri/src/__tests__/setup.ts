import "@testing-library/jest-dom/vitest";
Element.prototype.scrollIntoView = () => {};
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
afterEach(() => cleanup());

import { golesteCiorne } from "../lib/ciorne";
// ciornele țin cât aplicația: între teste se golesc
afterEach(golesteCiorne);
