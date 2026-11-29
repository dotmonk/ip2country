import { createHash } from "crypto";
import { execSync } from "child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import * as path from 'path';
import * as https from 'https';
import * as zlib from 'zlib';
import { promisify } from 'util';
import { ipv4ToNumber, ipv6ToBigInt, RangesData } from ".";

const gzip = promisify(zlib.gzip);

export const DATAFILE = path.join(__dirname, "data.json.gz");
export const DETAILSFILE = path.join(__dirname, "details.json")

// Function to calculate the start and end addresses of a CIDR range as BigInt pairs
function ipv6CidrToRange(cidr: string) {
    const [network, prefix] = cidr.split('/');
    const prefixLength = parseInt(prefix, 10);

    if (prefixLength < 0 || prefixLength > 128) {
        throw new Error('Invalid CIDR prefix length');
    }

    // Get the base address as BigInt
    const [baseUpper, baseLower] = ipv6ToBigInt(network);

    // Calculate the number of variable bits
    const totalBits = 128;
    const variableBits = totalBits - prefixLength;

    // Start address: Set variable bits to 0
    let startUpper = baseUpper;
    let startLower = baseLower;

    // End address: Set variable bits to 1
    let endUpper = baseUpper;
    let endLower = baseLower;

    if (variableBits > 0) {
        if (variableBits >= 64) {
            // All lower 64 bits are variable
            startLower = BigInt(0);
            endLower = BigInt('0xFFFFFFFFFFFFFFFF');
            // Adjust upper bits if variable bits exceed 64
            const upperVariableBits = variableBits - 64;
            if (upperVariableBits > 0) {
                const mask = (BigInt(1) << BigInt(upperVariableBits)) - BigInt(1);
                startUpper = baseUpper & (~mask); // Clear variable bits
                endUpper = baseUpper | mask; // Set variable bits to 1
            }
        } else {
            // Variable bits are in the lower 64 bits
            const mask = (BigInt(1) << BigInt(variableBits)) - BigInt(1);
            startLower = baseLower & (~mask); // Clear variable bits
            endLower = baseLower | mask; // Set variable bits to 1
        }
    }

    return {
        startUpper,
        startLower,
        endUpper,
        endLower
    };
}

function ipv4CidrToRange(cidr: string) {
    const [ip, value] = cidr.split('/');
    let prefixLength: number;
    // If value is a prefix (contains a dot, unlikely), parse as prefix, else treat as count
    if (parseInt(value, 10) <= 32) {
        prefixLength = parseInt(value, 10);
    } else {
        // Value is a count, so calculate prefix length
        const count = parseInt(value, 10);
        prefixLength = 32 - Math.log2(count);
    }
    const ipNum = ipv4ToNumber(ip);
    const mask = (0xffffffff << (32 - prefixLength)) >>> 0; // Unsigned 32-bit
    const startNumber = ipNum & mask;
    const endNumber = startNumber + (1 << (32 - prefixLength)) - 1;
    return { startNumber, endNumber };
}

const sources: { id: string; urls: string[] }[] = [
    {
        id: "apnic",
        urls: [
            "https://ftp.apnic.net/apnic/stats/apnic/delegated-apnic-latest",
            "https://ftp.ripe.net/pub/stats/apnic/delegated-apnic-latest",
        ],
    },
    {
        id: "afrinic",
        urls: [
            "https://ftp.afrinic.net/pub/stats/afrinic/delegated-afrinic-extended-latest",
            "https://ftp.ripe.net/pub/stats/afrinic/delegated-afrinic-extended-latest",
        ],
    },
    {
        id: "arin",
        urls: [
            "https://ftp.arin.net/pub/stats/arin/delegated-arin-extended-latest",
            "https://ftp.ripe.net/pub/stats/arin/delegated-arin-extended-latest",
        ],
    },
    {
        id: "lacnic",
        urls: [
            "https://ftp.lacnic.net/pub/stats/lacnic/delegated-lacnic-extended-latest",
            "https://ftp.ripe.net/pub/stats/lacnic/delegated-lacnic-extended-latest",
        ],
    },
    {
        id: "ripencc",
        urls: [
            "https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest",
            "https://ftp.apnic.net/stats/ripe-ncc/delegated-ripencc-extended-latest",
        ],
    },
];

const STALL_MS = 30000;
const OVERALL_MS = 180000;
const MAX_REDIRECTS = 5;

function downloadOnce(originalUrl: string, family: 4 | 6, redirectCount: number): Promise<string> {
    return new Promise((resolve, reject) => {
        let settled = false;
        let stall: ReturnType<typeof setTimeout> | undefined;
        let overall: ReturnType<typeof setTimeout> | undefined;
        let req!: import("http").ClientRequest;
        const finish = (err: Error | null, value?: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(stall);
            clearTimeout(overall);
            if (err) reject(err);
            else resolve(value ?? "");
        };
        const fail = (message: string) => {
            finish(new Error(`IPv${family} ${originalUrl}: ${message}`));
            req.destroy();
        };
        // Node's socket timeout does not fire once response headers have arrived,
        // so a stalled body would hang the job. These timers cover that gap.
        const armStall = () => {
            clearTimeout(stall);
            stall = setTimeout(() => fail(`no data for ${STALL_MS}ms`), STALL_MS);
        };
        req = https.get(originalUrl, {
            family,
            headers: { "User-Agent": "ip2country-update" },
        }, (res) => {
            armStall();
            const status = res.statusCode ?? 0;
            if ([301, 302, 303, 307, 308].includes(status)) {
                const redirectUrl = res.headers.location;
                res.resume();
                clearTimeout(stall);
                clearTimeout(overall);
                if (!redirectUrl) {
                    finish(new Error(`Redirect (${status}) without Location header for ${originalUrl}`));
                    return;
                }
                if (redirectCount >= MAX_REDIRECTS) {
                    finish(new Error(`Max redirects (${MAX_REDIRECTS}) exceeded for ${originalUrl}`));
                    return;
                }
                const resolvedUrl = new URL(redirectUrl, originalUrl).href;
                downloadOnce(resolvedUrl, family, redirectCount + 1).then(
                    (body) => finish(null, body),
                    (err) => finish(err instanceof Error ? err : new Error(String(err))),
                );
                return;
            }
            if (status !== 200) {
                res.resume();
                finish(new Error(`HTTP ${status} for ${originalUrl}`));
                return;
            }
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer | string) => {
                armStall();
                chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            });
            res.on("end", () => finish(null, Buffer.concat(chunks).toString("utf8")));
            res.on("error", (err) => finish(new Error(`IPv${family} ${originalUrl}: ${err.message}`)));
        });
        overall = setTimeout(() => fail(`exceeded ${OVERALL_MS}ms`), OVERALL_MS);
        armStall();
        req.on("error", (err) => {
            if (settled) return;
            finish(new Error(`IPv${family} ${originalUrl}: ${err.message}`));
        });
    });
}

async function downloadSource(source: { id: string; urls: string[] }): Promise<string> {
    const failures: string[] = [];
    for (const sourceUrl of source.urls) {
        for (const family of [4, 6] as const) {
            try {
                console.log(`Downloading ${source.id} from ${sourceUrl} over IPv${family}...`);
                const content = await downloadOnce(sourceUrl, family, 0);
                if (!content.includes("|ipv4|") && !content.includes("|ipv6|")) {
                    throw new Error(`IPv${family} ${sourceUrl}: response is not an RIR delegated file`);
                }
                return content;
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                console.warn(message);
                failures.push(message);
            }
        }
    }
    throw new Error(`Failed to download ${source.id} stats. ${failures.join(" | ")}`);
}

export async function updateDataFile(datafile:string, detailsfile:string) {
    const newRangesData: RangesData = {
        ipv4: [],
        ipv6: [],
        codeToDetails: JSON.parse(readFileSync(detailsfile, "utf8")),
    };
    for (const source of sources) {
        const content = await downloadSource(source);
        content.split('\n')
            .filter((line: string) => line && !line.startsWith('#'))
            .forEach((line: string) => {
                // eslint-disable-next-line @typescript-eslint/no-unused-vars
                const [_, countryCode, type, start, value, __, status] = line.split('|');
                if (!["assigned", "allocated"].includes(status) || !["ipv6", "ipv4"].includes(type)) {
                    return;
                }
                let cc = countryCode || "AP";
                if (!newRangesData.codeToDetails.hasOwnProperty(cc)) {
                    throw Error(`Mismatch in new data from Regional Internet Registries. Missing code "${cc}"`);
                }
                if (type === 'ipv6') {
                    const cidr = `${start}/${value}`;
                    const { startUpper, startLower, endUpper, endLower } = ipv6CidrToRange(cidr);
                    newRangesData.ipv6.push({
                        startUpper,
                        endUpper,
                        startLower,
                        endLower,
                        code: cc
                    });
                }
                if (type === 'ipv4') {
                    const cidr = `${start}/${value}`;
                    const { startNumber, endNumber } = ipv4CidrToRange(cidr);
                    newRangesData.ipv4.push({
                        start: startNumber,
                        end: endNumber,
                        code: cc
                    });
                }
            });
    }
    const ranges: {
        type: "ipv4"|"ipv6";
        cidr:string;
        code:"loopback"|"private"|"link-local"|"cgnat";
    }[] = [
        // IPv4 Local/Internal
        { type: 'ipv4', cidr: '127.0.0.0/8', code: 'loopback' },
        { type: 'ipv4', cidr: '10.0.0.0/8', code: 'private' },
        { type: 'ipv4', cidr: '172.16.0.0/12', code: 'private' },
        { type: 'ipv4', cidr: '192.168.0.0/16', code: 'private' },
        { type: 'ipv4', cidr: '169.254.0.0/16', code: 'link-local' },
        { type: 'ipv4', cidr: '100.64.0.0/10', code: 'cgnat' },
        // IPv6 Local/Internal
        { type: 'ipv6', cidr: '::1/128', code: 'loopback' },
        { type: 'ipv6', cidr: 'fc00::/7', code: 'private' },
        { type: 'ipv6', cidr: 'fe80::/10', code: 'link-local' },
    ];
    for (const { type, cidr, code } of ranges) {
        if (type === "ipv4") {
            const { startNumber, endNumber } = ipv4CidrToRange(cidr);
            newRangesData.ipv4.push({
                start: startNumber,
                end: endNumber,
                code
            });
        } else if (type === "ipv6") {
            const { startUpper, startLower, endUpper, endLower } = ipv6CidrToRange(cidr);
            newRangesData.ipv6.push({
                startUpper,
                endUpper,
                startLower,
                endLower,
                code
            });
        } else {
            throw Error("Invalid type found in other ranges");
        }
        if (!newRangesData.codeToDetails.hasOwnProperty(code)) {
            throw Error(`Mismatch in loopback, private, link-local and cgnat ranges. Missing code "${code}"`);
        }

    }

    const jsonString = JSON.stringify(
        newRangesData,
        (_, value) => (typeof value === 'bigint' ? `bigint:${value.toString()}` : value),
        2
    );

    // Compress the JSON string
    const compressedData = await gzip(jsonString);

    // Write the compressed data to the file
    writeFileSync(datafile, compressedData);
}

function sha256File(file: string): string {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
}

// data.json.gz is gitignored, so CI checkouts do not have the file the hash compares against.
// Pull it out of the latest release tarball (same layout as `npm pack`).
function restorePreviousDataFile(datafile: string): void {
    if (existsSync(datafile)) return;
    console.log("Local data file missing; fetching it from the latest GitHub release...");
    let tag = "";
    try {
        tag = execSync("gh release view --json tagName -q .tagName", { encoding: "utf8" }).trim();
    } catch (err) {
        const stderr = err && typeof err === "object" && "stderr" in err ? String((err as { stderr?: unknown }).stderr) : "";
        const message = `${err instanceof Error ? err.message : String(err)}\n${stderr}`;
        if (!/release not found|HTTP 404/i.test(message)) {
            throw err;
        }
        console.log("No previous release found; a new data file will be published.");
        return;
    }
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) {
        throw new Error(`Unexpected release tag from gh: ${tag}`);
    }
    const version = tag.slice(1);
    const tmpDir = path.join("/tmp", `ip2c-previous-${version}`);
    const tmpTarball = path.join(tmpDir, "package.tgz");
    rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });
    const patterns = [`dotmonk-ip2country-${version}.tgz`, `ip2country-${version}.tgz`];
    let downloaded = false;
    let lastError: unknown;
    for (const pattern of patterns) {
        try {
            execSync(`gh release download ${tag} -p ${pattern} -O ${tmpTarball}`, { stdio: "pipe" });
            downloaded = true;
            break;
        } catch (err) {
            // Older releases used the unscoped tarball name.
            lastError = err;
        }
    }
    if (!downloaded) {
        const detail = lastError instanceof Error ? lastError.message : String(lastError);
        throw new Error(`Could not download a package tarball from release ${tag}: ${detail}`);
    }
    execSync(`tar -xzf ${tmpTarball} -C ${tmpDir}`);
    const extracted = path.join(tmpDir, "package", "data.json.gz");
    if (!existsSync(extracted)) {
        throw new Error(`Release ${tag} tarball does not contain package/data.json.gz`);
    }
    copyFileSync(extracted, datafile);
}

(async () => {
    if(process.env.THIS_IS_A_GITHUB_AUTOUPDATE !== "1") {
        console.error("This script is intended to be run only by GitHub Actions.");
        process.exit(1);
    }
    console.log("Updating data file...");
    restorePreviousDataFile(DATAFILE);
    const hashBefore = existsSync(DATAFILE) ? sha256File(DATAFILE) : "";
    await updateDataFile(DATAFILE, DETAILSFILE);
    const hashAfter = sha256File(DATAFILE);
    if (hashBefore === hashAfter) {
        console.log("Data file is up to date, no changes.");
        process.exit(0);
    }
    console.log("Data file has been updated.");
    console.log("Running tests...");
    execSync("npm run test");
    console.log("Tests passed.");
    console.log("Updating version in package.json and README.md...");
    const packageJson = JSON.parse(readFileSync('./package.json', { encoding: 'utf8' })) as { version: string };
    const currentBare = packageJson.version; // 1.0.0
    const currentVersion = `v${currentBare}`; // v1.0.0
    const newVersion = execSync("npm version patch --no-git-tag-version", { encoding: "utf8" }).replace("\n", ""); // v1.0.1
    const newBare = newVersion.replace(/^v/, ""); // 1.0.1
    const readme = readFileSync('./README.md', { encoding: 'utf8' });
    // Bump both the "/vX.Y.Z/" path segment and the scoped "dotmonk-ip2country-X.Y.Z.tgz" asset name
    const updatedReadme = readme
        .replaceAll(currentVersion, newVersion)
        .replaceAll(`dotmonk-ip2country-${currentBare}.tgz`, `dotmonk-ip2country-${newBare}.tgz`);
    writeFileSync('./README.md', updatedReadme, { encoding: 'utf8' });
    console.log(`Version updated from ${currentVersion} to ${newVersion}`);
    console.log("Packing release tarball...");
    // `files` in package.json allow-lists data.json.gz, so it is bundled even though git ignores it
    // Scoped packages pack as "<scope>-<name>-<version>.tgz"
    const tarball = `dotmonk-ip2country-${newBare}.tgz`;
    execSync("npm pack", { stdio: "inherit" });
    console.log("Committing and pushing changes...");
    // data.json.gz and *.tgz are gitignored, so only the package.json/README version bump is committed
    execSync(`git add .`);
    execSync(`git commit -m "Release ${newVersion}"`);
    execSync(`git tag ${newVersion}`);
    execSync(`git push --tags origin main`);
    console.log("Creating GitHub release with bundled data...");
    execSync(`gh release create ${newVersion} ${tarball} --title "${newVersion}" --notes "Daily data update"`, { stdio: "inherit" });
    console.log("All done!");
})();
