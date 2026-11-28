import { createHash } from 'node:crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

// One call to PropRetire with the connection's key, shared by both nodes. A
// refusal comes back as PropRetire's code, with each field it names, so a
// run's error says what to change.

export const credential = 'propRetireApi';

type Context = IExecuteFunctions | IHookFunctions;

export interface Options {
	qs?: IDataObject;
	body?: IDataObject;
	allow?: number[];
	itemIndex?: number;
}

export interface Answer {
	status: number;
	body: IDataObject | IDataObject[];
}

interface Refusal {
	code?: string;
	params?: { needs?: string };
	fields?: Record<string, string>;
	retryAfterSeconds?: number;
}

export const ask = async (
	context: Context,
	method: string,
	path: string,
	options: Options = {},
): Promise<Answer> => {
	const { site } = await context.getCredentials(credential);
	const response = (await context.helpers.httpRequestWithAuthentication.call(context, credential, {
		method: method as IHttpRequestMethods,
		url: `${String(site).replace(/\/+$/, '')}/api/v1${path}`,
		qs: options.qs,
		body: options.body,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	})) as { statusCode: number; body: IDataObject | IDataObject[] };
	const allowed = options.allow !== undefined && options.allow.includes(response.statusCode);
	if ((response.statusCode >= 200 && response.statusCode < 300) || allowed) {
		return { status: response.statusCode, body: response.body };
	}
	throw refusal(context, response, options.itemIndex);
};

// refusal is PropRetire's code, what the key lacks on key_cannot, and each
// field it refused, as its error lists them.
const refusal = (
	context: Context,
	response: { statusCode: number; body: IDataObject | IDataObject[] },
	itemIndex?: number,
): NodeApiError => {
	const body = (response.body ?? {}) as { error?: Refusal };
	const error: Refusal = body.error ?? {};
	const code = error.code ?? `status ${response.statusCode}`;
	const parts: string[] = [];
	if (error.params?.needs) parts.push(`the key needs ${error.params.needs}`);
	for (const [field, why] of Object.entries(error.fields ?? {})) parts.push(`${field}: ${why}`);
	if (error.retryAfterSeconds) parts.push(`try again in ${error.retryAfterSeconds} seconds`);
	return new NodeApiError(context.getNode(), error as JsonObject, {
		message: `PropRetire refused this: ${code}`,
		description: parts.length > 0 ? parts.join('; ') : undefined,
		httpCode: String(response.statusCode),
		itemIndex,
	});
};

// operationId is the same for a retry of the same run of the same item, so a
// step n8n tries again adds or sends nothing more, and new for any other run.
export const operationId = (...parts: Array<string | number | undefined>): string => {
	const hex = createHash('sha256').update(parts.join('\n')).digest('hex');
	const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
