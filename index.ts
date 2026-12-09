import {
    AutocompleteOptions,
    AutocompleteResult,
    Comment,
    CommentIds,
    Data,
    DeleteOptions,
    DeleteResult,
    EditOptions,
    EditResult,
    Everything,
    EverythingData,
    GetGroupOptions,
    GetGroupResult,
    GetInboxOptions,
    GetInboxResult,
    GetMeResult,
    GetNestedCommentsOptions,
    GetNestedCommentsResult,
    GetPostOptions,
    GetPostResult,
    GetPostsOptions,
    GetPostsResult,
    GetUserDetailsOptions,
    GetUserDetailsResult,
    GetUserOptions,
    GetUserResult,
    Group,
    IService,
    Kind,
    MarkReadOptions,
    MarkReadResult,
    Post,
    SaveOptions,
    SaveResult,
    SearchOptions,
    SearchResult,
    SearchType,
    ServiceOptions,
    SubmitCommentOptions,
    SubmitCommentResult,
    SubmitPostOptions,
    SubmitPostResult,
    SubscribeOptions,
    SubscribeResult,
    Success,
    Unimplemented,
    User,
    UserDetail,
    VoteDirection,
    VoteOptions,
    VoteResult,
} from "everything-sdk";
import {
    CommentSortType,
    CommentView,
    Community as LemmyCommunity,
    CommunityView,
    LemmyHttp,
    Person as LemmyPerson,
    PersonView,
    Post as LemmyPost,
    PostView,
    PrivateMessageView,
    SearchResponse,
    SearchType as LemmySearchType,
    SortType
} from "lemmy-js-client";

const maxQuery = 50

type SearchResponseTypes = LemmyCommunity | LemmyPerson | LemmyPost
type SearchTypes = CommunitySearchType | UserSearchType | PostSearchType

type ParsedThingId = {
    kind: Kind.Post | Kind.Comment
    numericId: string
    instance?: string
}


interface InputInfo  {
    primaryInput: string,
    inputAtInstance: string | undefined,
    instance: string | undefined,
    postId: string
}

type Filters = {
    limit: number,
    page: number
    sort?: SortType
    primarySort?: string
}

type CommentFilters = {
    limit: number,
    sort?: CommentSortType
}

type AutocompleteFilters = {
    limit: number,
    q: string,
    searchType: ISearchTypeConstructor
}

type SearchFilters = {
    limit: number,
    page: number,
    q: string,
    searchType: ISearchTypeConstructor
}

interface ISearchTypeConstructor {
    new (lemmyService: LemmyService, searchResponse: SearchResponse): SearchTypes
    searchTypeName: LemmySearchType
}

interface ISearchType<T extends SearchResponseTypes, TData extends Data> {
    filterResults(predicate?: (result: T) => boolean): this
    buildResults(): Promise<Array<EverythingData<TData>>>
}

abstract class SearchTypeBase<T extends SearchResponseTypes, TData extends Data> implements ISearchType<T, TData> {
    readonly lemmyService: LemmyService
    readonly searchResponse: SearchResponse

    constructor(lemmyService: LemmyService, searchResponse: SearchResponse) {
        this.lemmyService = lemmyService
        this.searchResponse = searchResponse
    }

    abstract filterResults(predicate?: (result: T) => boolean): this;

    abstract buildResults(): Promise<Array<EverythingData<TData>>>;
}

const CommunitySearchTypeBase = SearchTypeBase<LemmyCommunity, Group>
const UserSearchTypeBase = SearchTypeBase<LemmyPerson, User>
const PostSearchTypeBase = SearchTypeBase<LemmyPost, Post>


class CommunitySearchType extends CommunitySearchTypeBase {
    static readonly searchTypeName: LemmySearchType = "Communities"

    filterResults(predicate?: (result: LemmyCommunity) => boolean): this {
        //TODO: Consider moving much of this logic to the base
        this.searchResponse.communities = predicate
        ? this.searchResponse.communities.filter(communityView => predicate(communityView.community))
        : this.searchResponse.communities

        return this
    }

    async buildResults(): Promise<Array<EverythingData<Group>>> {
        return this.searchResponse.communities.map(group => this.lemmyService.buildGroup(group))
    }
}

class UserSearchType extends UserSearchTypeBase {
    static readonly searchTypeName: LemmySearchType = "Users"

    filterResults(predicate?: (result: LemmyPerson) => boolean): this {
        this.searchResponse.users = predicate
        ? this.searchResponse.users.filter(personView => predicate(personView.person))
        : this.searchResponse.users

        return this
    }

    async buildResults(): Promise<Array<EverythingData<User>>> {
        return this.searchResponse.users.map(user => this.lemmyService.buildUser(user))
    }
}

class PostSearchType extends PostSearchTypeBase {
    static readonly searchTypeName: LemmySearchType = "Posts"

    filterResults(predicate?: (result: LemmyPost) => boolean): this {
        this.searchResponse.posts = predicate
        ? this.searchResponse.posts.filter(postView => predicate(postView.post))
        : this.searchResponse.posts

        return this
    }

    async buildResults(): Promise<Array<EverythingData<Post>>> {
        return await Promise.all(this.searchResponse.posts.map(post => this.lemmyService.buildPost(post)))
    }
}

const searchTypes: {[key in SearchType]: ISearchTypeConstructor} = {
    [SearchType.Group]: CommunitySearchType,
    [SearchType.User]: UserSearchType,
    [SearchType.Post]: PostSearchType
}


const kbin = 'kbin.social';

export default class LemmyService implements IService {
    readonly searchInstance = 'lemdro.id'
    readonly serviceDomain = process.env.LEMMY_SERVICE_DOMAIN
    readonly defaultInstance = process.env.LEMMY_DEFAULT_INSTANCE!
    readonly kbinDefaultInstance = process.env.LEMMY_DEFAULT_INSTANCE!

    options?: ServiceOptions

    client?: LemmyHttp
    inputInfo?: InputInfo

    init(options?: ServiceOptions): IService {
        this.options = options
        return this
    }

    /** Authenticated calls against the logged-in user's home instance (JWT in `options.headers`). */
    setAuthClient(instance?: string): this is { client: LemmyHttp; inputInfo: InputInfo } {
        const instanceOrDefault = (instance || this.defaultInstance).toLowerCase()
        this.client = new LemmyHttp(`https://${instanceOrDefault}`, { headers: this.options?.headers })
        this.inputInfo = { primaryInput: '', inputAtInstance: undefined, instance, postId: '' }
        return true
    }

    setClientForThing(parsed: ParsedThingId): this is { client: LemmyHttp; inputInfo: InputInfo } {
        const instanceOrDefault = (parsed.instance || this.defaultInstance).toLowerCase()
        this.client = new LemmyHttp(`https://${instanceOrDefault}`, { headers: this.options?.headers })
        this.inputInfo = {
            primaryInput: '',
            inputAtInstance: undefined,
            instance: parsed.instance,
            postId: parsed.kind === Kind.Post ? parsed.numericId : '',
        }
        return true
    }

    async resolveCommunityId(group: string): Promise<number | undefined> {
        if (!this.setClient(group)) return undefined
        const communityResponse = await this.client!.getCommunity({
            name: this.inputInfo!.inputAtInstance?.toLowerCase(),
        })
        return communityResponse.community_view.community.id
    }

    lemmyScore(direction: VoteDirection): number {
        if (direction === 1) return 1
        if (direction === -1) return -1
        return 0
    }

    async vote({ id, direction }: VoteOptions): Promise<VoteResult> {
        const parsed = parseThingId(id)
        if (!this.setClientForThing(parsed)) return new Unimplemented()

        const score = this.lemmyScore(direction)
        if (parsed.kind === Kind.Comment) {
            await this.client.likeComment({ comment_id: Number(parsed.numericId), score })
        } else {
            await this.client.likePost({ post_id: Number(parsed.numericId), score })
        }

        return { id: parsed.numericId, likes: direction }
    }

    async save({ id, save }: SaveOptions): Promise<SaveResult> {
        const parsed = parseThingId(id)
        if (!this.setClientForThing(parsed)) return new Unimplemented()

        if (parsed.kind === Kind.Comment) {
            await this.client.saveComment({ comment_id: Number(parsed.numericId), save })
        } else {
            await this.client.savePost({ post_id: Number(parsed.numericId), save })
        }

        return new Success()
    }

    async subscribe({ group, action }: SubscribeOptions): Promise<SubscribeResult> {
        const communityId = await this.resolveCommunityId(group)
        if (communityId === undefined) return new Unimplemented()

        if (!this.setAuthClient(this.inputInfo?.instance)) return new Unimplemented()

        const communityResponse = await this.client.followCommunity({
            community_id: communityId,
            follow: action === 'sub',
        })

        return this.buildGroup(communityResponse.community_view, group)
    }

    async submitPost({ group, title, text, url }: SubmitPostOptions): Promise<SubmitPostResult> {
        const communityId = await this.resolveCommunityId(group)
        if (communityId === undefined) return new Unimplemented()

        if (!this.setAuthClient(this.inputInfo?.instance)) return new Unimplemented()

        const postResponse = await this.client.createPost({
            name: title,
            community_id: communityId,
            body: text,
            url: text ? undefined : url,
        })

        this.inputInfo = {
            ...this.inputInfo!,
            instance: this.inputInfo!.instance,
            postId: postResponse.post_view.post.id.toString(),
        }

        return this.buildPost(postResponse.post_view)
    }

    async submitComment({ parentId, text }: SubmitCommentOptions): Promise<SubmitCommentResult> {
        const parsed = parseThingId(parentId)
        if (!this.setClientForThing(parsed)) return new Unimplemented()

        let postId: number
        let parentCommentId: number | undefined

        if (parsed.kind === Kind.Comment) {
            parentCommentId = Number(parsed.numericId)
            const commentResponse = await this.client.getComment({ id: parentCommentId })
            postId = commentResponse.comment_view.post.id
            this.inputInfo = { ...this.inputInfo!, postId: postId.toString() }
        } else {
            postId = Number(parsed.numericId)
        }

        const commentResponse = await this.client.createComment({
            content: text,
            post_id: postId,
            parent_id: parentCommentId,
        })

        return this.buildComment(commentResponse.comment_view)
    }

    async edit({ id, text }: EditOptions): Promise<EditResult> {
        const parsed = parseThingId(id)
        if (!this.setClientForThing(parsed)) return new Unimplemented()

        if (parsed.kind === Kind.Comment) {
            const commentResponse = await this.client.editComment({
                comment_id: Number(parsed.numericId),
                content: text,
            })
            return this.buildComment(commentResponse.comment_view)
        }

        const postResponse = await this.client.editPost({
            post_id: Number(parsed.numericId),
            body: text,
        })

        return this.buildPost(postResponse.post_view)
    }

    async delete({ id }: DeleteOptions): Promise<DeleteResult> {
        const parsed = parseThingId(id)
        if (!this.setClientForThing(parsed)) return new Unimplemented()

        if (parsed.kind === Kind.Comment) {
            await this.client.deleteComment({ comment_id: Number(parsed.numericId), deleted: true })
        } else {
            await this.client.deletePost({ post_id: Number(parsed.numericId), deleted: true })
        }

        return new Success()
    }

    async getMe(): Promise<GetMeResult> {
        if (!this.setAuthClient()) return new Unimplemented()

        const site = await this.client.getSite()
        const localUser = site.my_user?.local_user_view
        if (!localUser) return new Unimplemented()

        return this.buildUser({
            person: localUser.person,
            counts: localUser.counts,
            is_admin: false,
        })
    }

    async getInbox({ where, limit, page }: GetInboxOptions): Promise<GetInboxResult> {
        if (!this.setAuthClient()) return new Unimplemented()

        const filters = {
            limit: Math.min(limit ?? maxQuery, maxQuery),
            page: Number(page || 1),
            unread_only: where === 'unread',
        }

        if (where === 'sent') {
            const site = await this.client.getSite()
            const creatorId = site.my_user?.local_user_view.person.id
            if (creatorId === undefined) return new Unimplemented()

            const pmResponse = await this.client.getPrivateMessages({
                ...filters,
                creator_id: creatorId,
            })

            const children = pmResponse.private_messages.map(pm => this.buildInboxPrivateMessage(pm))
            children.sort((a, b) => b.data.created_utc - a.data.created_utc)

            return Everything.list({
                dist: children.length,
                children,
            })
        }

        const [repliesResponse, mentionsResponse, pmResponse] = await Promise.all([
            this.client.getReplies(filters),
            this.client.getPersonMentions(filters),
            this.client.getPrivateMessages(filters),
        ])

        const children: Array<EverythingData<Post | Comment>> = []

        for (const reply of repliesResponse.replies) {
            this.inputInfo = {
                ...this.inputInfo!,
                instance: new URL(reply.community.actor_id).host,
                postId: reply.post.id.toString(),
            }
            children.push(this.buildComment(reply as CommentView))
        }

        for (const mention of mentionsResponse.mentions) {
            this.inputInfo = {
                ...this.inputInfo!,
                instance: new URL(mention.community.actor_id).host,
                postId: mention.post.id.toString(),
            }
            children.push(this.buildComment(mention as CommentView))
        }

        for (const pm of pmResponse.private_messages) {
            children.push(this.buildInboxPrivateMessage(pm))
        }

        children.sort((a, b) => b.data.created_utc - a.data.created_utc)

        return Everything.list({
            dist: children.length,
            children: children.slice(0, filters.limit),
        })
    }

    async markRead({ ids }: MarkReadOptions): Promise<MarkReadResult> {
        if (!this.setAuthClient()) return new Unimplemented()

        for (const id of ids) {
            const parsed = parseThingId(id)
            const numericId = Number(parsed.numericId)

            try {
                await this.client.markPrivateMessageAsRead({
                    private_message_id: numericId,
                    read: true,
                })
                continue
            } catch {
                // not a private message id
            }

            const replies = await this.client.getReplies({ limit: maxQuery, unread_only: true })
            const reply = replies.replies.find(r => r.comment.id === numericId)
            if (reply) {
                await this.client.markCommentReplyAsRead({
                    comment_reply_id: reply.comment_reply.id,
                    read: true,
                })
                continue
            }

            const mentions = await this.client.getPersonMentions({ limit: maxQuery, unread_only: true })
            const mention = mentions.mentions.find(m => m.comment.id === numericId)
            if (mention) {
                await this.client.markPersonMentionAsRead({
                    person_mention_id: mention.person_mention.id,
                    read: true,
                })
            }
        }

        return new Success()
    }

    buildInboxPrivateMessage = (pm: PrivateMessageView): EverythingData<Comment> => {
        const createdUtc = Math.floor(new Date(pm.private_message.published).getTime() / 1000)
        const author = this.inputAtNonDefaultInstance(pm.creator.name, new URL(pm.creator.actor_id).host)
        const id = pm.private_message.id.toString()

        return Everything.comment({
            id,
            name: `${Kind.Comment}_${id}`,
            body: pm.private_message.content,
            author,
            author_fullname: `${Kind.User}_${pm.creator.id}`,
            created_utc: createdUtc,
            created: createdUtc,
            score: 0,
            ups: 0,
            downs: 0,
            depth: 0,
            parent_id: `${Kind.Comment}_${id}`,
            link_id: `${Kind.Post}_${id}`,
            subreddit: 'messages',
            subreddit_name_prefixed: 'r/messages',
            permalink: `/message/inbox/${id}`,
        }).buildHtmlFromMarkdown()
    }

    setClient(input = '', {ids, group, search}: {ids?: CommentIds, group?: string, search?: boolean} = {}): this is {client: LemmyHttp, inputInfo: InputInfo} {
        // Everything public URLs use host:entity; Lemmy wire format uses name@host.
        const [primaryInput, inputInstance] = splitEntity(input)
        const [postId = '', postInstance] = ids?.postId ? splitEntity(ids.postId) : (['', undefined] as const)
        const [, groupInstance] = group ? splitEntity(group) : (['', undefined] as const)

        const instance = (postId ? postInstance : groupInstance || inputInstance)
        const instanceOrDefault = instance || this.defaultInstance
        const connectionInstance = instanceOrDefault === kbin ? this.kbinDefaultInstance : search ? this.searchInstance : instanceOrDefault

        const inputAtInstance = primaryInput ? `${primaryInput}@${instanceOrDefault}` : undefined

        this.client = new LemmyHttp(`https://${connectionInstance.toLowerCase()}`, {headers: this.options?.headers})
        this.inputInfo = {primaryInput, inputAtInstance, instance, postId}

        return true
    }

    async getGroup({group}: GetGroupOptions): Promise<GetGroupResult> {
        if(!this.setClient(group)) return new Unimplemented()

        const communityResponse = await this.client.getCommunity({
            name: this.inputInfo.inputAtInstance?.toLowerCase()
        })

        return this.buildGroup(communityResponse.community_view, group);
    }


    async autocomplete({query, limit, exact, searchType}: AutocompleteOptions): Promise<AutocompleteResult> {
        if(this.defaultInstance == kbin || !this.setClient(query, {search: true})) return new Unimplemented()

        //TODO: Consider combining with similar function below
        //TODO: Consider using type_ "All" when more than one type is available.
        const search = async ({searchType, ...filters}: AutocompleteFilters) => {
            const searchResponse = await this.client!.search({
                type_: searchType!.searchTypeName,
                listing_type: this.inputInfo!.instance ? "Local" : "All",
                sort: "TopAll",
                ...filters
            })

            return new searchType!(this, searchResponse)
                .filterResults(result => exact
                    ? result.name.toLowerCase() === filters.q!.toLowerCase()
                    : result.name.toLowerCase().startsWith(filters.q!.toLowerCase()))
                .buildResults()
        }

        let filters = processAutocompleteFilters(limit, this.inputInfo.primaryInput, exact, searchType)
        const results: Array<EverythingData> = []

        if (!Array.isArray(filters)) {
            filters = [filters]
        }

        for (const result of filters.map(search)) {
            results.push(...await result);
        }

        return Everything.list({
            dist: results.length,
            children: results
        })
    }

    async search({group, query, limit, page, sort, secondarySort, searchType, searchInGroup}: SearchOptions): Promise<SearchResult> {
        if(this.defaultInstance == kbin || !this.setClient(query, {group, search: true})) return new Unimplemented()

        const search = async ({searchType, ...filters}: SearchFilters) => {
            const searchResponse = await this.client!.search({
                community_name: searchInGroup ? group?.toLowerCase() : undefined,
                type_: searchType!.searchTypeName,
                // listing_type: this.inputInfo!.instance ? "Local" : "All",
                sort: "TopAll",
                ...filters
            })

            return new searchType!(this, searchResponse)
                .buildResults()
        }

        let filters = processSearchFilters(limit, page, sort, secondarySort, this.inputInfo.primaryInput, searchType)

        const results: Array<EverythingData> = []

        if (!Array.isArray(filters)) {
            filters = [filters]
        }

        for (const result of filters.map(search)) {
            results.push(...await result);
        }

        return Everything.list({
            dist: results.length,
            children: results
        })
    }

    async getNestedComments({ids, limit, depth, sort, group}: GetNestedCommentsOptions): Promise<GetNestedCommentsResult> {
        const filters = processCommentFilters(limit, sort);

        const post = await this.getPost({id: ids.postId, group})
        if (post instanceof Unimplemented) return new Unimplemented()

        if(!this.setClient(group, {ids})) return new Unimplemented()

        const commentsResponse = await this.client.getComments({
            post_id: Number(this.inputInfo.postId),
            parent_id: ids.commentId ? Number(ids.commentId) : undefined,
            type_: "All",
            max_depth: depth,
            ...filters
        })

        const nestedComments = this.nestComments(ids, commentsResponse.comments)
        // const everythingPost = post.data.children[0].data
        //
        // const more = everythingPost.num_comments - commentsResponse.comments.length
        // if (more > 0) {
        //     nestedComments.push(Everything.moreComments({
        //         parent_id: everythingPost.id,
        //         depth: 0,
        //         id: everythingPost.parent_id,
        //         name: `${Kind.MoreComments}_more`,
        //         count: more,
        //         children: ['more']
        //     }))
        // }

        return [
            Everything.list({
                dist: 1,
                children: [post],
            }),
            Everything.list({
                children: nestedComments,
            })
        ]
    }

    async getPost({id, group}: GetPostOptions): Promise<GetPostResult> {
        if(!this.setClient(group, {ids: {postId: id}})) return new Unimplemented()

        const postResponse = await this.client.getPost({
            id: Number(this.inputInfo.postId)
        })

        return await this.buildPost(postResponse.post_view)
    }

    async getPosts({limit, page, sort, secondarySort, group}: GetPostsOptions): Promise<GetPostsResult> {
        const {primarySort, ...filters} = processFilters(limit, page, sort, secondarySort);

        if (!this.setClient(group)) return new Unimplemented()
        if (this.defaultInstance === kbin && !this.inputInfo.inputAtInstance) return new Unimplemented()

        const postsResponse = await this.client.getPosts({
            community_name: this.inputInfo.inputAtInstance?.toLowerCase(),
            type_: "All",
            ...filters
        })

        const posts = await Promise.all(postsResponse.posts.map(this.buildPost))

        return Everything.list({
            after: posts.length ? (filters.page + 1).toString() : null,
            dist: posts.length,
            children: posts,
            before: filters.page > 1 ? (filters.page - 1).toString() : null
        });
    }

    async getUser({username}: GetUserOptions): Promise<GetUserResult> {
        if(!this.setClient(username)) return new Unimplemented()

        // Lemmy 0.19 rejects limit:0 on getPersonDetails ("unknown"); omit limit
        // when we only need the person_view for /user/.../about.
        const personDetailsResponse = await this.client.getPersonDetails({
            username: this.inputInfo.inputAtInstance?.toLowerCase(),
        })

        return this.buildUser(personDetailsResponse.person_view);
    }

    async getUserDetails({limit, page, sort, secondarySort, userDetail, username}: GetUserDetailsOptions): Promise<GetUserDetailsResult> {
        const {primarySort, ...filters} = processFilters(limit, page, sort, secondarySort);

        if(!this.setClient(username)) return new Unimplemented()

        const personDetailsResponse = await this.client.getPersonDetails({
            username: this.inputInfo.inputAtInstance?.toLowerCase(),
            ...filters
        })

        const posts = personDetailsResponse.posts
        const comments = personDetailsResponse.comments

        switch (userDetail) {
            case UserDetail.Comments:
                return Everything.list({
                    after: comments.length ? (filters.page + 1).toString() : null,
                    dist: comments.length,
                    children: comments.map(this.buildComment),
                    before: filters.page > 1 ? (filters.page - 1).toString() : null
                })
            case UserDetail.Submitted:
                return Everything.list({
                    after: posts.length ? (filters.page + 1).toString() : null,
                    dist: posts.length,
                    children: await Promise.all(posts.map(this.buildPost)),
                    before: filters.page > 1 ? (filters.page - 1).toString() : null
                })
            case UserDetail.Overview:
                const details = [...await Promise.all(posts.map(this.buildPost)), ...comments.map(this.buildComment)]
                switch (primarySort || 'New') {
                    case 'New':
                        details.sort((left, right) => right.data.created_utc - left.data.created_utc)
                        break
                    case 'Old':
                        details.sort((left, right) => left.data.created_utc - right.data.created_utc)
                        break
                    case 'Top':
                        details.sort((left, right) => right.data.score - left.data.score)
                        break
                    case 'Hot':
                        // Lemmy 0.19 removed aggregate hot_rank; score is the closest local stand-in.
                        details.sort((left, right) => right.data.score - left.data.score)
                        break
                }

                return Everything.list<Post|Comment>({
                    after: details.length ? (filters.page + 1).toString() : null,
                    dist: details.length,
                    children: details,
                    before: filters.page > 1 ? (filters.page - 1).toString() : null
                })
            default:
                return new Unimplemented()
        }
    }


    buildPost = async (postView: PostView): Promise<EverythingData<Post>> => {
        const id= this.inputAtNonDefaultInstance(postView.post.id.toString(), this.inputInfo!.instance || '')
        const title = postView.post.name;
        const postSubreddit = this.inputAtNonDefaultInstance(postView.community.name, new URL(postView.community.actor_id).host)
        const subredditNamePrefixed = `r/${postSubreddit}`
        const numComments = postView.counts.comments
        const permalink = `/r/${postSubreddit}/comments/${id}`
        const author = this.inputAtNonDefaultInstance(postView.creator.name, new URL(postView.creator.actor_id).host)
        const authorFullname = `${Kind.User}_${postView.creator.id}`
        const ups = postView.counts.upvotes
        const downs = postView.counts.downvotes
        const score = postView.counts.score
        const createdUtc = Math.floor(new Date(postView.post.published).getTime() / 1000)
        const name = `${Kind.Post}_${id}`
        const pinned = postView.post.featured_local || postView.post.featured_community
        const url = postView.post.url || `https://${this.serviceDomain}${permalink}`
        const domain = postView.post.url ? new URL(url).hostname : `self.${postSubreddit}`
        const selftext = postView.post.body
        const isSelf = !!selftext

        return await Everything.post({
            id: id,
            title: title || '',
            name: name,
            url: url,
            subreddit: postSubreddit,
            subreddit_name_prefixed: subredditNamePrefixed,
            num_comments: numComments,
            permalink: permalink,
            author: author,
            author_fullname: authorFullname,
            ups: ups,
            downs: downs,
            score: score,
            created: createdUtc,
            created_utc: createdUtc,
            is_self: isSelf,
            selftext: selftext || '',
            pinned: pinned,
            stickied: pinned,
            domain: domain,
        })
            .buildHtmlFromMarkdown()
            .buildMetadata(this.options)
    };

    buildComment = (commentView: CommentView): EverythingData<Comment> => {
        const id = commentView.comment.id.toString()
        const parentId = getParentId(commentView)
        const postId = this.inputAtNonDefaultInstance(commentView.post.id.toString(), this.inputInfo!.instance || '')
        const postSubreddit = this.inputAtNonDefaultInstance(commentView.community.name, new URL(commentView.community.actor_id).host)
        const subredditNamePrefixed = `r/${postSubreddit}`
        const author = this.inputAtNonDefaultInstance(commentView.creator.name, new URL(commentView.creator.actor_id).host)
        const authorFullname = `${Kind.User}_${commentView.creator.id}`
        const ups = commentView.counts.upvotes
        const downs = commentView.counts.downvotes
        const score = commentView.counts.score
        const createdUtc = Math.floor(new Date(commentView.comment.published).getTime() / 1000)
        const body = commentView.comment.content
        const linkId = `${Kind.Post}_${postId}`;
        const name = `${Kind.Comment}_${id}`
        // const count = commentView.counts.child_count
        const depth = commentView.comment.path.split('.').length - 2
        const permalink = `/r/${postSubreddit}/comments/${postId}/_/${id}/`
        const distinguished = commentView.comment.distinguished

        return Everything.comment({
            id: id,
            link_id: linkId,
            name: name,
            parent_id: parentId ? `${Kind.Comment}_${parentId}` : linkId,
            subreddit: postSubreddit,
            subreddit_name_prefixed: subredditNamePrefixed,
            author: author,
            author_fullname: authorFullname,
            ups: ups,
            downs: downs,
            score: score,
            created_utc: createdUtc,
            created: createdUtc,
            body: body,
            // count: count || undefined,
            depth: depth,
            permalink: permalink,
            stickied: distinguished,
        })
            .buildHtmlFromMarkdown()
    };

    buildGroup = (communityView: CommunityView, subreddit?: string): EverythingData<Group> => {
        const createdUtc = Math.floor(new Date(communityView.counts.published).getTime() / 1000);
        const displayName = subreddit || this.inputAtNonDefaultInstance(communityView.community.name, new URL(communityView.community.actor_id).host)

        return Everything.group({
            name: `${Kind.Group}_${communityView.community.id}`,
            display_name: displayName,
            display_name_prefixed: `r/${displayName}`,
            title: communityView.community.name,
            id: communityView.community.id.toString(),
            subscribers: communityView.counts.subscribers,
            accounts_active: communityView.counts.users_active_day,
            active_user_count: communityView.counts.users_active_month,
            created: createdUtc,
            created_utc: createdUtc,
            community_icon: communityView.community.icon,
            icon_img: communityView.community.icon,
            banner_img: communityView.community.banner,
            banner_background_image: communityView.community.banner,
            mobile_banner_image: communityView.community.banner,
            description: communityView.community.description,
            // description_html: communityView.community.description,
            public_description: communityView.community.description,
            // public_description_html: communityView.community.description,
            over18: communityView.community.nsfw,
        })
            .buildHtmlFromMarkdown()
    };

    buildUser = (personView: PersonView): EverythingData<User> => {
        const createdUtc = Math.floor(new Date(personView.person.published).getTime() / 1000);
        const displayName = this.inputAtNonDefaultInstance(personView.person.name, new URL(personView.person.actor_id).host)
        return Everything.user({
            icon_img: personView.person.avatar,
            name: displayName,
            id: personView.person.id.toString(),
            // Lemmy 0.19 PersonAggregates no longer expose post/comment scores.
            total_karma: 0,
            link_karma: 0,
            comment_karma: 0,
            created_utc: createdUtc,
            created: createdUtc,
            subreddit: {
                name: `${Kind.Group}_${personView.person.id}`,
                display_name: `u_${displayName}`,
                display_name_prefixed: `u/${displayName}`,
                description: personView.person.bio,
                public_description: personView.person.bio,
                subreddit_type: 'user',
                url: `/user/${displayName}`,
                icon_img: personView.person.avatar,
                title: personView.person.display_name,
                banner_img: personView.person.banner,
            }
        })
    };

    nestComments = (ids: CommentIds, flatComments: CommentView[]): Array<EverythingData<Comment>> => {
        let rootId
        const comments: {[key: string]: Array<{commentView: CommentView, everythingComment: EverythingData<Comment>}>} = {}

        for (const commentView of flatComments) {
            const parentId = getParentId(commentView);
            comments[parentId] ??= [];
            comments[parentId].push({commentView, everythingComment: this.buildComment(commentView)})

            if (commentView.comment.id.toString() === ids.commentId) {
                rootId = parentId
            }
        }

        for (const commentId in comments) {
            for (const container of comments[commentId]) {
                const replies = comments[container.commentView.comment.id] || []
                // const more = container.commentView.counts.child_count - replies.length
                // if (more > 0) {
                //     replies.push(Everything.moreComments({
                //         parent_id: container.everythingComment.data.id,
                //         depth: container.everythingComment.data.depth + 1,
                //         id: container.everythingComment.data.id,
                //         name: `${Kind.Comment}_more`,
                //         count: more,
                //         children: ['more']
                //     }))
                // }
                if (replies.length) {
                    container.everythingComment.data.replies = Everything.list({
                        children: replies.map(container => container.everythingComment),
                    })
                }
            }
        }

        return comments[rootId || '0']?.map(container => container.everythingComment) ?? [];
    };


    inputAtNonDefaultInstance = (input: string, instance: string) => instance && instance !== this.defaultInstance ? `${input}@${instance}` : input
}

function processFilters(limit: number, page: string | undefined, sort: string | undefined, secondarySort: string | undefined): Filters {
    limit = Math.min(limit, maxQuery)
    const pageNumber = Number(page || 1)

    let primarySort
    if (sort) {
        primarySort = capitalizeFirstLetter(sort.toLowerCase())
        sort = `${primarySort}${secondarySort ? capitalizeFirstLetter(secondarySort.toLowerCase()) : ''}`
        sort = sortTypes.includes(sort) ? sort : sortTypes.includes(primarySort) ? primarySort : undefined
    }
    return {
        limit,
        page: pageNumber,
        sort: sort as SortType,
        primarySort
    };
}

function processCommentFilters(limit: number, sort: string | undefined): CommentFilters {
    limit = Math.min(limit, maxQuery)

    if (sort) {
        sort = capitalizeFirstLetter(sort.toLowerCase())
        sort = commentSortTypes.includes(sort) ? sort : undefined
    }

    return {
        limit,
        sort: sort as CommentSortType
    };
}


function processSearchTypeFilters(filters: any, searchType: SearchType | Array<SearchType> | SearchType.Group | SearchType.Post | SearchType.User) {
    const createFilter = (searchType: SearchType) => ({
        ...filters,
        searchType: searchTypes[searchType]
    })

    return Array.isArray(searchType)
        ? searchType.map(createFilter)
        : createFilter(searchType)
}

function processSearchFilters(limit: number, page: string | undefined, sort: string | undefined, secondarySort: string | undefined, query: string, searchType: SearchType | Array<SearchType>): SearchFilters | Array<SearchFilters>  {
    limit = Math.min(estimateSearchLimit(limit, query), maxQuery)
    const filters = {q: query, ...processFilters(limit, page, sort, secondarySort)}
    return processSearchTypeFilters(filters, searchType);
}

function processAutocompleteFilters(limit: number, query: string, exact: boolean | undefined, searchType: SearchType | Array<SearchType>): AutocompleteFilters | Array<AutocompleteFilters> {
    limit = exact ? Math.min(estimateSearchLimit(limit, query), maxQuery) : Math.min(limit, maxQuery)
    const filters = {limit, q: query}
    return processSearchTypeFilters(filters, searchType)
}

function estimateSearchLimit(autocompleteLimit: number, query: string, scalingFactor = 8) {
    const maxQueryLength = 25;
    const normalizedQueryLength = query.length / maxQueryLength;
    const inverseNormalizedQueryLength = 1 - normalizedQueryLength;
    return Math.max(autocompleteLimit, Math.round(autocompleteLimit * (1 + inverseNormalizedQueryLength * scalingFactor)));
}

function getParentId(commentView: CommentView): number {
    const pathSegments = commentView.comment.path.split('.')
    return Number(pathSegments[pathSegments.length - 2]);
}

function capitalizeFirstLetter(str: string): string {
    if (str.length === 0) {
        return str
    }

    const firstChar = str.charAt(0).toUpperCase()
    const restOfString = str.slice(1)

    return firstChar + restOfString
}

/** Parse Reddit-style fullnames (`t3_123`, `t1_456`) or bare ids with optional `@instance`. */
function parseThingId(id: string): ParsedThingId {
    if (id.startsWith(`${Kind.Post}_`)) {
        const [numericId, instance] = splitEntity(id.slice(`${Kind.Post}_`.length))
        return { kind: Kind.Post, numericId, instance }
    }
    if (id.startsWith(`${Kind.Comment}_`)) {
        const [numericId, instance] = splitEntity(id.slice(`${Kind.Comment}_`.length))
        return { kind: Kind.Comment, numericId, instance }
    }
    const [numericId, instance] = splitEntity(id)
    return { kind: Kind.Post, numericId, instance }
}

/** Split Everything `host:entity` or Lemmy `name@host` into [entity, host?]. */
function splitEntity(value: string): [string, string | undefined] {
    const at = value.indexOf('@')
    if (at !== -1) {
        return [value.slice(0, at), value.slice(at + 1) || undefined]
    }
    // host:entity — host contains dots; entity is the last colon segment
    const colon = value.lastIndexOf(':')
    if (colon !== -1 && value.includes('.', 0) && colon > value.indexOf('.')) {
        return [value.slice(colon + 1), value.slice(0, colon) || undefined]
    }
    return [value, undefined]
}

// export function buildHtmlRedirect(path) {
//     if (path.matches)
// }

/**
 * Reddit `/api/morechildren` equivalent. Lemmy returns full comment trees from `getComments`;
 * this stub satisfies clients that call the route without loading extra children.
 */
export async function getMoreNestedComments(_options: GetNestedCommentsOptions): Promise<GetNestedCommentsResult> {
    return [
        Everything.list({ dist: 0, children: [] }),
        Everything.list({ children: [] }),
    ]
}

const sortTypes = ["Active", "Hot", "New", "Old", "TopDay", "TopWeek", "TopMonth", "TopYear", "TopAll", "MostComments", "NewComments", "TopHour", "TopSixHour", "TopTwelveHour", "TopThreeMonths", "TopSixMonths", "TopNineMonths"]

const commentSortTypes = ["Hot", "Top", "New", "Old"]
