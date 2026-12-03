import type { Role } from "./components/Login";

export type EmployeeRole = Exclude<Role, "client">;
export declare const allowedFor: Record<EmployeeRole, string[]>;
export declare const landingFor: Record<Role, string>;
export declare function resolveWorkspaceRoute(role: Role, route: string): string;
export declare function isAllowedWorkspaceRoute(role: EmployeeRole, route: string): boolean;
export declare function hasMatchingDatabaseModules(role: EmployeeRole, moduleCodes: readonly string[]): boolean;
