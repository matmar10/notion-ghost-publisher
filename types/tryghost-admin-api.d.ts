declare module '@tryghost/admin-api' {
  interface GhostAdminAPIOptions {
    url: string;
    key: string;
    version?: string;
  }

  interface PostAddOptions {
    source?: 'html';
  }

  interface PostData {
    title: string;
    html?: string;
    status?: 'draft' | 'published' | 'scheduled';
    custom_excerpt?: string;
    meta_description?: string;
    codeinjection_head?: string;
    feature_image?: string;
    feature_image_caption?: string;
  }

  interface PostEditData {
    id: string;
    title?: string;
    html?: string;
    status?: 'draft' | 'published' | 'scheduled';
    custom_excerpt?: string;
    meta_description?: string;
    codeinjection_head?: string;
    feature_image?: string;
    feature_image_caption?: string;
    updated_at: string;
  }

  interface PostReadOptions {
    id: string;
    include?: string;
  }

  interface PostBrowseOptions {
    filter?: string;
    limit?: number;
    page?: number;
    include?: string;
  }

  interface Tag {
    id: string;
    name: string;
    slug: string;
  }

  interface Post {
    id: string;
    uuid: string;
    slug: string;
    title: string;
    html: string;
    status: string;
    updated_at: string;
    custom_excerpt?: string;
    meta_description?: string;
    tags?: Tag[];
  }

  interface BrowseResult extends Array<Post> {
    meta?: {
      pagination: {
        page: number;
        limit: number;
        pages: number;
        total: number;
      };
    };
  }

  interface Posts {
    add(data: PostData, options?: PostAddOptions): Promise<Post>;
    edit(data: PostEditData, options?: PostAddOptions): Promise<Post>;
    read(options: PostReadOptions): Promise<Post>;
    browse(options?: PostBrowseOptions): Promise<BrowseResult>;
  }

  class GhostAdminAPI {
    constructor(options: GhostAdminAPIOptions);
    posts: Posts;
  }

  export = GhostAdminAPI;
}
