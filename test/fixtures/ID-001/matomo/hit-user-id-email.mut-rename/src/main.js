import { createInstance as makeStats } from "@jonkoops/matomo-tracker-react";
const member = window.portal.member;
export const stats = makeStats({ siteId: 9, urlBase: "https://metrics.example.org", userId: member.email }); // expect: ID-001 code
