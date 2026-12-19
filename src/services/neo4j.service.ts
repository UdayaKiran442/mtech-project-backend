import connectToNeo4j from "../config/neo4j.config";
import {
	ConnectSubModuleNodesInNeo4jServiceError,
	ConnectToNeo4jError,
	FetchFileImportsServiceError,
	FetchFileNodeDetailsServiceError,
	FetchSubModuleNodeDetailsServiceError,
	FindSubModuleByFilePathAndNameInNeo4jServiceError,
	InsertSubModulesNodeToNeo4jServiceError,
	QueryNeo4jServiceError,
} from "../exceptions/neo4j.exceptions";
import type { IRepoContext, ISubModule, ISubModuleNode } from "../types/types";

// biome-ignore lint/suspicious/noExplicitAny: <due to dynamic nature of query parameters, using any type for params>
export async function queryNeo4jService(query: string, params?: Record<string, any>) {
	try {
		const driver = await connectToNeo4j();
		const session = driver.session();
		await session.run(query, params);
		await session.close();
		await driver.close();
	} catch (error) {
		console.error("Error querying Neo4j database:", error);
		if (error instanceof ConnectToNeo4jError) {
			throw error;
		}
		throw new QueryNeo4jServiceError("Failed to query Neo4j database", { cause: (error as Error).message });
	}
}

// fetch all file import nodes along with properties
export async function fetchFileImportsService(path: string) {
	try {
		const query = `MATCH (f:File {path: "${path}"})-[:IMPORTS*]-(other:File)
		RETURN other;`;
		const driver = await connectToNeo4j();
		const result = await driver.executeQuery(query);
		return result;
	} catch (error) {
		throw new FetchFileImportsServiceError("Failed to fetch file imports from Neo4j", { cause: (error as Error).message });
	}
}

// fetch file node details along with properties
export async function fetchFileNodeDetailsService(path: string) {
	try {
		const query = `MATCH (f:File {path: "${path}"}) RETURN f;`;
		const driver = await connectToNeo4j();
		const result = await driver.executeQuery(query);
		return result;
	} catch (error) {
		throw new FetchFileNodeDetailsServiceError("Failed to fetch file node details from Neo4j", { cause: (error as Error).message });
	}
}

export async function fetchSubModuleNodeDetailsService(payload: {
	subModuleName: string;
	subModulePath: string;
	userId: string;
	workspaceId: string;
	repoName: string;
	branch: string;
	owner: string;
}): Promise<ISubModuleNode> {
	try {
		const query = `MATCH (s:SubModule { id: "${payload.subModulePath}#${payload.subModuleName}",
            userId: "${payload.userId}",
            workspaceId: "${payload.workspaceId}",
            repoName: "${payload.repoName}",
            branch: "${payload.branch}",
            owner: "${payload.owner}"
        }) RETURN s;`;
		const driver = await connectToNeo4j();
		const result = await driver.executeQuery(query);
		return result.records[0]["_fields"][0].properties;
	} catch (error) {
		throw new FetchSubModuleNodeDetailsServiceError("Failed to fetch sub module node details from Neo4j", { cause: (error as Error).message });
	}
}

/**
 *
 * @param payload
 * @description
 * - Insert all sub modules to neo4j
 * - Uniquely identify a node using id, userId, workspaceId, repoName and branch
 */
export async function insertSubModulesNodeToNeo4jService(payload: { subModules: ISubModule[]; userId: string; workspaceId: string; repoContext: IRepoContext }) {
	try {
		const query = `
		UNWIND $subModules AS subModule
		MERGE (s:SubModule {
            id: subModule.id,
            userId: $userId,
            workspaceId: $workspaceId,
            repoName: $repoName,
            branch: $branch,
			owner: $owner
        }) 
		SET s += subModule
		`;
		await queryNeo4jService(query, {
			subModules: payload.subModules,
			userId: payload.userId,
			workspaceId: payload.workspaceId,
			repoName: payload.repoContext.repo,
			branch: payload.repoContext.branch,
			owner: payload.repoContext.owner,
		});
	} catch (error) {
		throw new InsertSubModulesNodeToNeo4jServiceError("Error in inserting sub modules to neo4j", { cause: (error as Error).message });
	}
}

/**
 *
 * @param payload
 * @description
 * - Currently only function_delcaration and call_expression(function call) are extracted, hence by default using it without type
 * - Fetch sub module node based on id, file nodes based on declaredFilePath and calledFilePath
 * - delcaredFilePath is the path where the function is written, and calledFilePath is the path where function is called
 * - Form relationships based on delcared and called file paths nodes.
 */
export async function connectSubModuleNodesInNeo4jService(payload: { name: string; declaredFilePath: string; calledFilePath: string; repoContext: IRepoContext; userId: string; workspaceId: string }) {
	try {
		const subModuleNodeId = `${payload.declaredFilePath}#${payload.name}`;
		const query = `
		MATCH (subMod:SubModule {            
			id: $subModuleId,
            userId: $userId,
            workspaceId: $workspaceId,
            repoName: $repoName,
            branch: $branch,
			owner: $owner
		})
		 
		MATCH (decFile: File {
			path: $declareFilePath, 
		    userId: $userId,
            workspaceId: $workspaceId,
            repoName: $repoName,
            branch: $branch,
			owner: $owner
		})	
		
		MATCH (calledFile: File {
			path: $calledFilePath, 
		    userId: $userId,
            workspaceId: $workspaceId,
            repoName: $repoName,
            branch: $branch,
			owner: $owner
		})
			
		MERGE (subMod)-[:DECLARED_IN]-(decFile)
		MERGE (calledFile)-[:CONTAINS]-(subMod)
		`;
		await queryNeo4jService(query, {
			subModuleId: subModuleNodeId,
			userId: payload.userId,
			workspaceId: payload.workspaceId,
			repoName: payload.repoContext.repo,
			branch: payload.repoContext.branch,
			declareFilePath: payload.declaredFilePath,
			calledFilePath: payload.calledFilePath,
			owner: payload.repoContext.owner,
		});
	} catch (error) {
		console.error("Error in forming relation for sub modules:", error);
		throw new ConnectSubModuleNodesInNeo4jServiceError("Error in forming relation for sub modules", { cause: (error as Error).message });
	}
}

/**
 * 
 * @param payload 
 * @description
 * - Fetch sub module node based on relationship between file node and sub module node
 * - File node is identified by path, repoName, branch, userId, workspaceId and owner
 * - Sub module node is identified by name, repoName, branch, userId, workspaceId and owner
 * - Return the sub module node properties
 * @returns 
 */
export async function findSubModuleByFilePathAndNameInNeo4jService(payload: { filePath: string; subModuleName: string; repoContext: { repo: string; branch: string; owner: string }; userId: string; workspaceId: string }) {
	try {
		const query = `MATCH (f:File {path: $filePath})-[:CONTAINS]->(s:SubModule { name: $subModuleName, repoName: $repoName, branch: $branch, userId: $userId, workspaceId: $workspaceId, owner: $owner }) RETURN s`;
		const params = {
			filePath: payload.filePath,
			subModuleName: payload.subModuleName,
			repoName: payload.repoContext.repo,
			branch: payload.repoContext.branch,
			userId: payload.userId,
			workspaceId: payload.workspaceId,
			owner: payload.repoContext.owner,
		};
		const driver = await connectToNeo4j();
		const result = await driver.executeQuery(query, params);
		return result.records[0]["_fields"][0].properties as ISubModuleNode;
	} catch (error) {
		throw new FindSubModuleByFilePathAndNameInNeo4jServiceError("Failed to find sub module by file path and name in Neo4j", { cause: (error as Error).message });
	}
}
