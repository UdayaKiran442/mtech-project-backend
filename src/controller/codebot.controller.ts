/** biome-ignore-all lint/complexity/useLiteralKeys: <""> */
import { CALL_EXPRESSION } from "../constants/subModuleType.constants";
import {
	AddChatbotMessageToDBError,
	CreateCodebotChatError,
	CreateCodebotChatInDBError,
	FetchCodebotChatByIdFromDBError,
	FetchCodebotChatMessagesByIdError,
	FetchCodebotChatMessagesByIdFromDBError,
	FetchUserCodebotChatsError,
	FetchUserCodebotChatsFromDBError,
	QueryCodebotError,
	UpdateCodebotChatNameError,
	UpdateCodebotChatNameInDBError,
} from "../exceptions/codebot.exceptions";
import { ForbiddenError, NotFoundError } from "../exceptions/common.exceptions";
import { FetchFileImportsServiceError, FetchFileNodeDetailsServiceError } from "../exceptions/neo4j.exceptions";
import { GenerateResponseFromSarvamServiceError } from "../exceptions/sarvam.exceptions";
import {
	addChatbotMessageToDB,
	createCodebotChatInDB,
	fetchCodebotChatByIdFromDB,
	fetchCodebotChatMessagesByIdFromDB,
	fetchUserCodebotChatsFromDB,
	updateCodebotChatNameInDB,
} from "../repository/codebot.repository";
import type { ICreateCodebotChatSchema, IFetchCodebotChatMessagesSchema, IFetchCodebotChatsSchema, IQueryCodebotSchema, IUpdateCodebotChatNameSchema } from "../routes/v1/codebot.route";
import { fetchFileImportsService, fetchFileNodeDetailsService, fetchSubModuleNodeDetailsService, findSubModuleByFilePathAndNameInNeo4jService } from "../services/neo4j.service";
import { generateResponseFromSarvamService } from "../services/sarvam.service";

export async function queryCodebot(payload: IQueryCodebotSchema) {
	try {
		let codeRecords: Array<{ type: "repo" | "subModule"; path: string; context: string }> = [];
		// unique selected file paths from user
		const selectedPaths = new Set(payload.selectedFiles.map((file) => file.path));
		// processed file paths
		const skippedPaths = new Set<string>();
		for (const file of payload.selectedFiles) {
			if (skippedPaths.has(file.path)) {
				console.log(`Skipping file ${file.path} as it has already been processed`);
				continue; // Skip this file as it has already been processed
			}
			if (file.type === "repo") {
				// fetch repo context here
				skippedPaths.add(file.path); // Mark the current file as processed
				// Fetch all file imports from neo4j
				const result = await fetchFileImportsService(file.path);
				// Fetch current file path node from Neo4j and push context to codeRecords array
				const currentFileNode = await fetchFileNodeDetailsService(file.path);
				if (!currentFileNode || currentFileNode.records.length === 0) {
					throw new QueryCodebotError(`No data found for file: ${file.path}`);
				}
				codeRecords.push({
					type: "repo",
					path: file.path,
					context: currentFileNode.records[0]["_fields"][0].properties.content,
				});
				console.log(`Fetched data for file ${file.path}:`, result?.records.length);
				if (!result || !result.records || result.records.length === 0) {
					throw new QueryCodebotError(`No data found for file: ${file.path}`);
				}

				// if there is another file in selectedFiles, check if it is imported by the current file, if yes, then skip that file in the loop
				for (const record of result.records) {
					codeRecords.push({
						type: "repo",
						path: record["_fields"][0].properties.path,
						context: record["_fields"][0].properties.content,
					});
					skippedPaths.add(record["_fields"][0].properties.path);
				}
			}
			if (file.type === "knowledgeBase") {
				// fetch knowledge base context here
			}
		}
		if (payload.selectedFiles.length > 1) {
			// filter out common file paths in codeRecords array and selectedPaths set just to make sure only user selected files are used for context and not any other import
			codeRecords = codeRecords.filter((record) => selectedPaths.has(record.path));
		}

		if (payload.selectedSubModules.length > 0) {
			for (const subModule of payload.selectedSubModules) {
				if (skippedPaths.has(subModule.subModuleId)) {
					continue; // Skip this sub module as it has already been processed
				}
				// fetch sub module node properties here
				const subModuleNode = await fetchSubModuleNodeDetailsService({
					branch: payload.repoContext.branch,
					subModuleName: subModule.subModuleName,
					subModulePath: subModule.subModulePath,
					userId: payload.userId,
					workspaceId: payload.workspaceId,
					repoName: payload.repoContext.repo,
					owner: payload.repoContext.owner,
				});
				codeRecords.push({
					context: subModuleNode.code,
					path: subModuleNode.filePath,
					type: "subModule",
				});
				skippedPaths.add(subModule.subModuleId); // Mark the current sub module as processed

				// if selected sub module is of type CALL_EXPRESSION, then fetch the declared submodule node
				if (subModule.moduleType === CALL_EXPRESSION) {
					// fetch the file path where the sub module is called
					// filePath -CONTAINS-> subModuleName fetch this relationship from neo4j to get declared sub module node and push to codeRecords array
					const subModuleNode = await findSubModuleByFilePathAndNameInNeo4jService({
						filePath: subModule.subModulePath,
						subModuleName: subModule.subModuleName,
						repoContext: payload.repoContext,
						userId: payload.userId,
						workspaceId: payload.workspaceId,
					});
					codeRecords.push({
						context: subModuleNode.code,
						path: subModuleNode.filePath,
						type: "subModule",
					});
					// add subModuleId to skippedPaths
					skippedPaths.add(subModuleNode.id);
				}
			}
		}

		const prompt = `You are a code assistant. You have been given the following code context from a user's repository:\n\n${codeRecords.map((record) => `File Path: ${record.path}\nContext:\n${record.context}\n`).join("\n")}\n\nThe user has asked the following question:\n\n${payload.query}\n\nPlease provide a detailed answer based on the provided code context. If the context is insufficient, indicate that more information is needed.`;
		const result = await generateResponseFromSarvamService({
			prompt,
			model: "sarvam-105b",
			temperature: 0.7,
		});
		if (!result) {
			throw new QueryCodebotError("No response received from Sarvam service");
		}
		// store the result in database
		const newChatbotMessage = await addChatbotMessageToDB({
			codebotChatId: payload.codebotChatId,
			prompt: payload.query,
			response: result,
		});

		return newChatbotMessage;
	} catch (error) {
		if (
			error instanceof QueryCodebotError ||
			error instanceof AddChatbotMessageToDBError ||
			error instanceof GenerateResponseFromSarvamServiceError ||
			error instanceof FetchFileImportsServiceError ||
			error instanceof FetchFileNodeDetailsServiceError
		) {
			throw error;
		}
		throw new QueryCodebotError("Failed to query codebot", { cause: (error as Error).message });
	}
}

export async function createCodebotChat(payload: ICreateCodebotChatSchema) {
	try {
		return await createCodebotChatInDB(payload);
	} catch (error) {
		if (error instanceof CreateCodebotChatInDBError) {
			throw error;
		}
		throw new CreateCodebotChatError("Failed to create codebot chat", { cause: (error as Error).message });
	}
}

export async function fetchUserCodebotChats(payload: IFetchCodebotChatsSchema) {
	try {
		return await fetchUserCodebotChatsFromDB(payload);
	} catch (error) {
		if (error instanceof FetchUserCodebotChatsFromDBError) {
			throw error;
		}
		throw new FetchUserCodebotChatsError("Failed to fetch user codebot chats", { cause: (error as Error).message });
	}
}

export async function updateCodebotChatName(payload: IUpdateCodebotChatNameSchema) {
	try {
		const codebotChat = await fetchCodebotChatByIdFromDB(payload.codebotChatId);
		if (!codebotChat || codebotChat.length === 0) {
			throw new NotFoundError(`Codebot chat with id ${payload.codebotChatId} not found`);
		}
		await updateCodebotChatNameInDB(payload);
	} catch (error) {
		if (error instanceof FetchCodebotChatByIdFromDBError || error instanceof UpdateCodebotChatNameInDBError || error instanceof NotFoundError) {
			throw error;
		}
		throw new UpdateCodebotChatNameError("Failed to update codebot chat name", { cause: (error as Error).message });
	}
}

export async function fetchCodebotChatMessagesById(payload: IFetchCodebotChatMessagesSchema) {
	try {
		// check if logged in user is the owner of the codebot chat
		const codebotChat = await fetchCodebotChatByIdFromDB(payload.codebotChatId);
		if (codebotChat.length === 0) {
			throw new NotFoundError(`Codebot chat with id ${payload.codebotChatId} not found`);
		}
		if (codebotChat[0].userId !== payload.userId && codebotChat[0].workspaceId !== payload.workspaceId) {
			throw new ForbiddenError(`User with id ${payload.userId} is not authorized to access codebot chat with id ${payload.codebotChatId}`);
		}
		return await fetchCodebotChatMessagesByIdFromDB(payload.codebotChatId);
	} catch (error) {
		if (error instanceof FetchCodebotChatByIdFromDBError || error instanceof NotFoundError || error instanceof ForbiddenError || error instanceof FetchCodebotChatMessagesByIdFromDBError) {
			throw error;
		}
		throw new FetchCodebotChatMessagesByIdError("Failed to fetch codebot chat messages by id", { cause: (error as Error).message });
	}
}
