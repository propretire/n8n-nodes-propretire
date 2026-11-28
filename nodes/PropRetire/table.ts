import steps from './steps.json';

// The steps and events of steps.json, which the backend's apps test writes
// from the API spec, so a field here is the API's own field under its own name.

export interface Field {
	name: string;
	label: string;
	help: string;
	type: string;
	in?: string;
	required?: boolean;
	list?: boolean;
	choices?: Array<{ label: string; value: string }>;
	fields?: Field[];
}

export interface Step {
	id: string;
	label: string;
	help: string;
	kind: string;
	method: string;
	path: string;
	permission: string;
	fields: Field[];
	one?: string;
	operationId?: boolean;
	finish?: string;
}

export interface Event {
	value: string;
	label: string;
	help: string;
	needsRead?: boolean;
}

export interface Table {
	steps: Step[];
	events: Event[];
	hook: string;
	unhook: string;
}

export const table = steps as unknown as Table;
