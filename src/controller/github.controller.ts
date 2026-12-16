import pLimit from "p-limit";
import {
	AddParsedRepoToDBError,
	CheckIfRepoParsedError,
	FetchRepoFilesFromDBError,
	GetAccessibleRepositoriesError,
	GetRepositoryBranchesError,
	InsertAllFilesError,
	InsertRepoFileToDBError,
	ParseRepositoryError,
	ProcessFileContentError,
	TraverseDirectoryError,
} from "../exceptions/github.exceptions";
import { ConnectSubModuleNodesInNeo4jServiceError, InsertSubModulesNodeToNeo4jServiceError, QueryNeo4jServiceError } from "../exceptions/neo4j.exceptions";
import { GetAccessibleRepositoriesServiceError, GetFileContentServiceError, GetRepositoryBranchesServiceError, GetRepositoryContentServiceError } from "../exceptions/octokit.exceptions";
import { FetchRepoSubModulesFromDBError } from "../exceptions/subModules.exceptions";
import { ExtractSubModulesError, FetchFileNodeError } from "../exceptions/treeSitter.exceptions";
import { addParsedRepoToDB, fetchRepoFilesFromDB, insertRepoFileToDB } from "../repository/github.repository";
import { fetchRepoSubModulesFromDB, insertSubModuleToDB } from "../repository/subModule.repository";
import type { IAccessibleRepositoriesSchema, ICheckIfRepoParsedSchema, IGetRepositoryBranchesSchema, IParsedRepositorySchema } from "../routes/v1/github.route";
import { connectSubModuleNodesInNeo4jService, insertSubModulesNodeToNeo4jService, queryNeo4jService } from "../services/neo4j.service";
import { getAccessibleRepositoriesService, getFileContentService, getRepositoryBranchesService, getRepositoryContentService } from "../services/octokit.service";
import type { IRepoFolder } from "../types/types";
import { resolvePaths } from "../utils/path.utils";
import { extractSubModules } from "../utils/treesitterV2.utils";

const limit = pLimit(10);

const transpiler = new Bun.Transpiler({
	target: "bun",
});

/**
 *
 * @param payload
 * @returns All accessible repositories for the given installation ID
 * @description
 * - Function takes installation ID as input.
 * - It fetches all accessible repositories for the given installation ID from Octokit service.
 * - It returns the list of accessible repositories.
 */
export async function fetchAccessibleRepositories(payload: IAccessibleRepositoriesSchema) {
	try {
		return await getAccessibleRepositoriesService(Number(payload.installationId));
	} catch (error) {
		if (error instanceof GetAccessibleRepositoriesServiceError) {
			throw error;
		}
		throw new GetAccessibleRepositoriesError("Failed to fetch accessible repositories", {
			cause: (error as Error).message,
		});
	}
}

/**
 *
 * @param payload
 * @returns Returns all the branches of the repository
 * @description
 * - Get all branches present in the repository
 */
export async function getRepositoryBranches(payload: IGetRepositoryBranchesSchema) {
	try {
		return await getRepositoryBranchesService({
			installationId: Number(payload.installationId),
			owner: payload.owner,
			repo: payload.repo,
		});
	} catch (error) {
		if (error instanceof GetRepositoryBranchesServiceError) {
			throw error;
		}
		throw new GetRepositoryBranchesError("Failed to fetch repository branches", {
			cause: (error as Error).message,
		});
	}
}

/**
 *
 * @param payload
 * @returns boolean value
 * @description
 * - This function is to check if repo and the chosen branch is parsed or not
 * - A repo is parsed only when all the files and sub modules are parsed and stored in the database and neo4j.
 * - Calls database function to check if the repo and branch is parsed or not
 * - Returns boolean value
 */
export async function checkIfRepoParsed(payload: ICheckIfRepoParsedSchema): Promise<boolean> {
	try {
		// fetch all repo files from db
		const parsedRepoFiles = await fetchRepoFilesFromDB(payload);
		// fetch all sub modules from db
		const repoSubModules = await fetchRepoSubModulesFromDB(parsedRepoFiles[0].parsedRepoId);
		// return boolean value based on the lenght of the parsedRepoFiles and repoSubModules
		return parsedRepoFiles.length > 0 && repoSubModules.length > 0;
	} catch (error) {
		if (error instanceof FetchRepoFilesFromDBError || error instanceof FetchRepoSubModulesFromDBError) {
			throw error;
		}
		throw new CheckIfRepoParsedError("Failed to check if repository is parsed", {
			cause: (error as Error).message,
		});
	}
}

// create a hash map to store file path and boolean value to check if the file is already parsed or not
const parsedFiles: Record<string, boolean> = {};

/**
 * Parses the repository and its files.
 * @param payload - The payload containing the repository information.
 * @returns A promise resolving to the parsed repository.
 * @description
 * - Function for parsing the repository and creating a knowledge graph of the repository.
 * - It fetches all files present in the repository using GitHub API.
 * - For each file, it checks if the file is already parsed, if yes, it skips the file.
 * - If the file is not parsed, it fetches the file content, code, imports and other metadata.
 * - It creates a node for the file in neo4j database.
 * - It checks if the file has imports, if yes, it processes each import recursively.
 * - It creates a relationship between the file and the imported file in neo4j database.
 * - It adds the file path to the map with value true to indicate that the file is parsed.
 * - It processes sub module nodes and adds to db.
 * - After processing all files, it adds the repository to the parsed_repos table in the database and files present in the repository along with parsedRepoId to the parsed_repo_files table.
 * - After processing all files, it clears the file map to free up memory.
 */
export async function parseRepository(payload: IParsedRepositorySchema) {
	try {
		// fetch all files in the repository
		const allFiles = await traverseDirectory(payload);
		console.log(`Total files found: ${allFiles.length}`);
		let index = 0;

		// for each file
		for (const filePath of allFiles) {
			console.log(`Processing file ${++index}/${allFiles.length}: ${filePath}`);
			// if the file is already parsed, skip it
			if (parsedFiles[filePath]) {
				continue;
			}
			// process the file content and store it in neo4j
			await processFileContent(payload, filePath);
		}
		console.log("Completed parsing all files");
		// after processing all files, add the repository to the parsed_repos table in the database and files present in the repository to the parsed_repo_files table in the database
		const newParsedRepo = await addParsedRepoToDB(payload);
		for (const filePath of allFiles) {
			const fileNameMatch = filePath.match(/[^/\\]+$/);
			const fileName = fileNameMatch?.[0];
			if (!fileName) {
				return;
			}
			console.log(`Inserting ${filePath} to db`);
			await insertRepoFileToDB({
				fileName,
				filePath,
				parsedRepoId: newParsedRepo.parsedRepoId,
			});
		}
		console.log("Completed inserting all files");
		// process sub modules
		const { resolvedImportPaths, subModules } = await extractSubModules({
			repoContext: {
				branch: payload.branch,
				installationId: Number(payload.installationId),
				owner: payload.owner,
				repo: payload.repoName,
			},
			userId: payload.userId,
			workspaceId: payload.workspaceId,
		});
		// insert all sub modules to neo4j
		await insertSubModulesNodeToNeo4jService({
			repoContext: {
				branch: payload.branch,
				installationId: Number(payload.installationId),
				owner: payload.owner,
				repo: payload.repoName,
			},
			subModules: subModules,
			userId: payload.userId,
			workspaceId: payload.workspaceId,
		});
		console.log("completed parsing submodules");
		// for every sub module create a node in neo4j
		for (const subModule of subModules) {
			// insert sub modules into the database in a new table called parsed_repo_sub_modules
			await insertSubModuleToDB({
				filePath: subModule.filePath,
				moduleName: subModule.name,
				moduleType: subModule.type,
				parsedRepoId: newParsedRepo.parsedRepoId,
			});
		}
		console.log("Completed inserting submodules to db");
		// connect nodes via relations
		for (const resolvedImportPath of resolvedImportPaths) {
			await connectSubModuleNodesInNeo4jService({
				calledFilePath: resolvedImportPath.calledFilePath,
				declaredFilePath: resolvedImportPath.declaredFilePath,
				name: resolvedImportPath.functionName,
				repoContext: {
					branch: payload.branch,
					installationId: Number(payload.installationId),
					owner: payload.owner,
					repo: payload.repoName,
				},
				userId: payload.userId,
				workspaceId: payload.workspaceId,
			});
		}
		console.log("Completed forming relationships");
		// resolvedImportPaths for creating relationships between edges
		return newParsedRepo;
	} catch (error) {
		if (
			error instanceof GetRepositoryContentServiceError ||
			error instanceof TraverseDirectoryError ||
			error instanceof QueryNeo4jServiceError ||
			error instanceof ProcessFileContentError ||
			error instanceof AddParsedRepoToDBError ||
			error instanceof InsertAllFilesError ||
			error instanceof InsertRepoFileToDBError ||
			error instanceof GetRepositoryContentServiceError ||
			error instanceof TraverseDirectoryError ||
			error instanceof GetFileContentServiceError ||
			error instanceof FetchFileNodeError ||
			error instanceof ExtractSubModulesError ||
			error instanceof InsertSubModulesNodeToNeo4jServiceError ||
			error instanceof ConnectSubModuleNodesInNeo4jServiceError
		) {
			throw error;
		}
		throw new ParseRepositoryError("Failed to parse repository", { cause: (error as Error).message });
	} finally {
		// clear the file map after processing the repository
		for (const key in parsedFiles) {
			delete parsedFiles[key];
		}
	}
}

export async function insertAllFiles(payload: { files: string[]; parsedRepoId: number }) {
	try {
		const limit = pLimit(10); // max 10 concurrent DB inserts

		const promises = payload.files.map((file) =>
			limit(async () => {
				const fileNameMatch = file.match(/[^/\\]+$/);

				const fileName = fileNameMatch?.[0];
				if (!fileName) {
					return;
				}

				await insertRepoFileToDB({
					parsedRepoId: payload.parsedRepoId,
					fileName,
					filePath: file,
				});
			}),
		);

		await Promise.all(promises);
	} catch (error) {
		if (error instanceof InsertRepoFileToDBError) {
			throw error;
		}
		throw new InsertAllFilesError("Failed to insert all files to DB", { cause: (error as Error).message });
	}
}

/**
 *
 * @param payload
 * @param filePath
 * @returns void
 * @description
 * - Function is to process the file and store in neo4j database.
 * - It checks if file is already parsed, if yes, it skips the file.
 * - If file is not parsed, it fetches the file content, code, imports and other metadata.
 * - It creates a node for the file in neo4j database.
 * - It checks if the file has imports, if yes, it processes each import recursively.
 * - It creates a relationship between the file and the imported file in neo4j database.
 * - It adds the file path to the map with value true to indicate that the file is parsed.
 */
export async function processFileContent(payload: IParsedRepositorySchema, filePath: string) {
	try {
		console.log(`Processing content for file: ${filePath}`);
		// get details of the file, code, imports, etc.
		const fileContent = await getFileContent(payload, filePath);
		console.log(`File content for ${filePath} fetched successfully: ${fileContent}`);
		if (!fileContent) {
			// throw error
			return;
		}

		// query to create node for the file
		const query = `MERGE (f:File {path: $path, repoName: $repoName, branch: $branch, userId: $userId, workspaceId: $workspaceId, owner: $owner }) SET f.name = $name, f.type = $type, f.content = $content`;
		// execute the query to create node for the file in neo4j
		await queryNeo4jService(query, {
			path: fileContent.path,
			name: fileContent.name,
			type: fileContent.type,
			content: fileContent.content,
			repoName: payload.repoName,
			branch: payload.branch,
			userId: payload.userId,
			workspaceId: payload.workspaceId,
			owner: payload.owner,
		});
		// add file path to the map with value true to indicate that the file is parsed
		parsedFiles[fileContent.path] = true;
		console.log(`File content for ${filePath} processed and stored in Neo4j. Processing imports...`);
		// check if file has imports, if yes, process each import
		if (fileContent.imports.length > 0) {
			console.log(`File ${filePath} has ${fileContent.imports.length} imports. Processing imports...`);
			// for each import
			for (const imp of fileContent.imports) {
				console.log(`Processing import: ${imp} for file: ${filePath}`);
				// check if the import is already parsed, if yes, create relationship in neo4j and skip to next import
				if (parsedFiles[imp]) {
					// create relationship in neo4j between the file and the imported file
					const edgeQuery = `MATCH (f1:File {path: $file1Path, f.repoName = $repoName, f.branch = $branch, f.userId = $userId, f.workspaceId = $workspaceId, f.owner = $owner}), (f2:File {path: $file2Path, f.repoName = $repoName, f.branch = $branch, f.userId = $userId, f.workspaceId = $workspaceId, f.owner = $owner}) MERGE (f1)-[:IMPORTS]->(f2)`;
					await queryNeo4jService(edgeQuery, {
						file1Path: fileContent.path,
						file2Path: imp,
						repoName: payload.repoName,
						branch: payload.branch,
						userId: payload.userId,
						workpsaceId: payload.workspaceId,
						owner: payload.owner,
					});
				} else {
					// if the import is not parsed
					const content = await getFileContent(payload, imp);
					console.log(`File content for import ${imp} fetched successfully: ${content}`);
					if (!content) {
						continue;
					}
					// create node for the imported file in neo4j
					const query = `MERGE (f:File{path: $path, repoName: $repoName, branch: $branch, userId: $userId, workspaceId: $workspaceId, owner: $owner}) SET f.name = $name, f.path = $path, f.type = $type, f.content = $content`;
					await queryNeo4jService(query, {
						path: content.path,
						name: content.name,
						type: content.type,
						content: content.content,
						repoName: payload.repoName,
						branch: payload.branch,
						userId: payload.userId,
						workspaceId: payload.workspaceId,
						owner: payload.owner,
					});
					// add import file path to the map with value true to indicate that the file is parsed
					parsedFiles[content.path] = true;
					// create relationship in neo4j between the file and the imported file for nodes which match repository, branch, workspaceId and userId
					const edgeQuery = `MATCH (f1:File {path: $file1Path, repoName: $repoName, branch: $branch, userId: $userId, workspaceId: $workspaceId, owner: $owner}), (f2:File {path: $file2Path, repoName: $repoName, branch: $branch, userId: $userId, workspaceId: $workspaceId, owner: $owner}) MERGE (f1)-[:IMPORTS]->(f2)`;
					await queryNeo4jService(edgeQuery, {
						file1Path: fileContent.path,
						file2Path: content.path,
						repoName: payload.repoName,
						branch: payload.branch,
						userId: payload.userId,
						workspaceId: payload.workspaceId,
						owner: payload.owner,
					});
					// if the imported file has imports, process them as well recursively
					if (content.imports.length > 0) {
						console.log(`Processing imports for file: ${imp}`);
						console.log(`File ${imp} has ${content.imports.length} imports. Processing imports...`);
						await processFileContent(payload, imp);
					}
				}
			}
		}
	} catch (error) {
		if (error instanceof GetFileContentServiceError || error instanceof QueryNeo4jServiceError) {
			throw error;
		}
		throw new ProcessFileContentError(`Failed to process file content for file ${filePath}`, { cause: (error as Error).message });
	}
}

/**
 *
 * @param payload
 * @param filePath
 * @returns code, imports and othe metadata of the file
 */
export async function getFileContent(payload: IParsedRepositorySchema, filePath: string) {
	try {
		// get file content
		const fileContent = await getFileContentService({
			branch: payload.branch,
			owner: payload.owner,
			repo: payload.repoName,
			installationId: Number(payload.installationId),
			path: filePath,
		});
		const decodedContent = Buffer.from(fileContent.content, "base64").toString("utf-8");
		const code = transpiler.transformSync(decodedContent, "ts");
		// fetch imports from the file and filter out only project relative imports (starting with ./, ../ or @/)
		const { imports } = transpiler.scan(code);
		const fileImportRegex = /^(\.\/|\.\.\/|@\/)/;
		const filteredImports = imports.length > 0 ? imports.filter((imp) => fileImportRegex.test(imp.path)) : [];
		const importPaths: string[] = [];
		if (filteredImports.length > 0) {
			// resolve the import paths to absolute paths and store them in an array
			for (const imp of filteredImports) {
				const normalisedPath = resolvePaths(filePath, imp.path);
				importPaths.push(normalisedPath);
			}
		}
		const match = fileContent.name.match(/\.([^.]+)$/);
		const type = match ? match[1] : "No extension found";
		return { content: code, imports: importPaths, size: fileContent.size, name: fileContent.name, path: fileContent.path, type: type };
	} catch (error) {
		if (error instanceof GetFileContentServiceError) {
			throw error;
		}
	}
}

/**
 * Traverses a directory in the GitHub repository and returns a list of all file paths.
 * @param payload The repository context.
 * @param path The path to the directory to traverse.
 * @returns A promise that resolves to an array of file paths.
 * @description
 * - Function takes repository context and an option path to traverse.
 * - Fetches all files present in the repository using GitHub API.
 * - If a folder is encountered, it recursively traverses that folder to fetch its contents.
 * - It passes the folder path as an optional parameter(path) to the function to fetch its contents.
 * - Filter out the unnecessary files like .gitignore, dist, build, package.json, package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lock, and files with extensions .md, .json, .yml, .yaml, .env.
 */
export async function traverseDirectory(payload: IParsedRepositorySchema, path?: string): Promise<string[]> {
	try {
		// fetch the contents of the repository at the given path (or root if no path is provided)
		const contents = path
			? await getRepositoryContentService(
					{
						branch: payload.branch,
						owner: payload.owner,
						repo: payload.repoName,
						installationId: Number(payload.installationId),
					},
					path,
				)
			: await getRepositoryContentService({
					branch: payload.branch,
					owner: payload.owner,
					repo: payload.repoName,
					installationId: Number(payload.installationId),
				});

		const files: string[] = [];

		// concurrently process each item, return if it is a valid file or recursively traverse if it is a directory
		const tasks = contents.map((item: IRepoFolder) =>
			limit(async () => {
				if (
					item.name === ".gitignore" ||
					item.name === "dist" ||
					item.name === "build" ||
					item.name === "package.json" ||
					item.name === "package-lock.json" ||
					item.name === "yarn.lock" ||
					item.name === "pnpm-lock.yaml" ||
					item.name === "bun.lock" ||
					item.name.includes(".md") ||
					item.name.includes(".json") ||
					item.name.includes(".yml") ||
					item.name.includes(".yaml") ||
					item.name.includes(".env")
				) {
					return;
				}

				if (item.type === "file") {
					return [item.path];
				}

				if (item.type === "dir") {
					return traverseDirectory(payload, item.path);
				}

				return;
			}),
		);

		// wait for all tasks to complete and flatten the results into a single array of file paths
		const results = await Promise.all(tasks);

		for (const result of results) {
			result && files.push(...result);
		}

		return files;
	} catch (error) {
		if (error instanceof GetRepositoryContentServiceError) {
			throw error;
		}
		throw new TraverseDirectoryError("Failed to traverse directory", { cause: (error as Error).message });
	}
}
