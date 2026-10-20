import type { ReactNode } from "react";
import { data } from "react-router";

import { pageTitle } from "../brand.ts";
import type { Route } from "./+types/not-found";

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Page not found") }];
}

export function loader(): never {
  throw data(null, { status: 404 });
}

export default function NotFound(): ReactNode {
  return null;
}
